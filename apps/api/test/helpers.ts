import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { createApp } from "../src/app.js";
import type { DraftAnswer, Passage } from "../src/chat/verify.js";
import { loadConfig, type Config } from "../src/config.js";
import type { DocumentSummary } from "../src/db/documents.js";
import { migrate } from "../src/db/migrate.js";
import { createPool, type Db } from "../src/db/pool.js";
import { startWorker, type Worker } from "../src/ingest/worker.js";
import type { ChatModel, Turn } from "../src/llm/chat.js";
import { EMBEDDING_DIMENSIONS, type Embedder } from "../src/llm/embeddings.js";

/**
 * A stand-in for the embedding model: each word adds weight to one dimension,
 * so texts that share words get similar vectors. Tests stay fast and offline.
 */
function wordVector(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % EMBEDDING_DIMENSIONS;
    vector[hash] = (vector[hash] ?? 0) + 1;
  }
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

export const fakeEmbedder: Embedder = {
  embedPassages: async (texts) => texts.map(wordVector),
  embedQuery: async (text) => wordVector(text),
};

/**
 * A stand-in for the answering model. A test decides what it "says", so the
 * checks that run on a model's output can be tested with honest, wrong, and
 * hostile drafts alike. It also records exactly which passages it was shown.
 */
export class ScriptedChatModel implements ChatModel {
  answerCalls: { question: string; passages: Passage[] }[] = [];
  rewriteCalls: { history: Turn[]; question: string }[] = [];
  respond: (question: string, passages: Passage[]) => DraftAnswer = () => ({ found: false, segments: [] });
  rewrite: (history: Turn[], question: string) => string = (_history, question) => question;

  reset(): void {
    this.answerCalls = [];
    this.rewriteCalls = [];
    this.respond = () => ({ found: false, segments: [] });
    this.rewrite = (_history, question) => question;
  }

  async rewriteQuestion(history: Turn[], question: string): Promise<string> {
    this.rewriteCalls.push({ history, question });
    return this.rewrite(history, question);
  }

  async answer(question: string, passages: Passage[]): Promise<DraftAnswer> {
    this.answerCalls.push({ question, passages });
    return this.respond(question, passages);
  }
}

export interface TestApp {
  baseUrl: string;
  chat: ScriptedChatModel;
  db: Db;
  config: Config;
  /** Pauses ingestion, so a test can look at the state while an upload is still waiting. */
  stopWorker: () => Promise<void>;
  startWorker: () => void;
  close: () => Promise<void>;
}

/**
 * Starts the API on a free port against a separate "<name>_test" database on
 * the same server as DATABASE_URL, creating and migrating it if needed.
 */
export async function startTestApp(): Promise<TestApp> {
  const base = loadConfig();
  const url = new URL(base.DATABASE_URL);
  const testName = `${url.pathname.slice(1)}_test`;

  const admin = new pg.Client({ connectionString: base.DATABASE_URL });
  await admin.connect();
  const exists = await admin.query("select 1 from pg_database where datname = $1", [testName]);
  if (exists.rowCount === 0) {
    await admin.query(`create database ${pg.escapeIdentifier(testName)}`);
  }
  await admin.end();

  url.pathname = `/${testName}`;
  const config: Config = { ...base, DATABASE_URL: url.toString(), NODE_ENV: "test" };
  const db = createPool(config.DATABASE_URL);
  await migrate(db);

  const chat = new ScriptedChatModel();
  const server: Server = createApp(db, config, { embedder: fakeEmbedder, chatModel: chat }).listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;

  let worker: Worker | null = startWorker(db, fakeEmbedder);

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    chat,
    db,
    config,
    stopWorker: async () => {
      await worker?.stop();
      worker = null;
    },
    startWorker: () => {
      worker ??= startWorker(db, fakeEmbedder);
    },
    close: async () => {
      await worker?.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.end();
    },
  };
}

export async function resetData(db: Db): Promise<void> {
  await db.query("truncate users cascade");
}

interface Reply {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- test replies are asserted field by field
  setCookie: string[];
}

/** A tiny browser stand-in: remembers the session cookie between requests. */
export class Client {
  cookie = "";

  constructor(private readonly baseUrl: string) {}

  private async send(method: string, path: string, init: RequestInit): Promise<Reply> {
    const res = await fetch(this.baseUrl + path, {
      ...init,
      method,
      headers: { ...(this.cookie ? { cookie: this.cookie } : {}), ...init.headers },
    });
    const setCookie = res.headers.getSetCookie();
    for (const line of setCookie) {
      const pair = line.split(";")[0] ?? "";
      this.cookie = pair.endsWith("=") ? "" : pair;
    }
    return { status: res.status, body: await res.json(), setCookie };
  }

  request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply> {
    return this.send(method, path, {
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  get = (path: string) => this.request("GET", path);
  post = (path: string, body?: unknown, headers?: Record<string, string>) =>
    this.request("POST", path, body ?? {}, headers);
  delete = (path: string) => this.request("DELETE", path);

  /** Sends a file the way the browser's upload form does. */
  upload(path: string, filename: string, data: Buffer, fields: Record<string, string> = {}): Promise<Reply> {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    form.set("file", new Blob([new Uint8Array(data)]), filename);
    return this.send("POST", path, { body: form });
  }

  async signUp(email: string): Promise<string> {
    const reply = await this.post("/api/auth/signup", { email, password: "correct horse battery" });
    return reply.body.user.id as string;
  }

  /** Uploads a file as a new document and waits until it is searchable. Returns its id. */
  async addDocument(filename: string, data: Buffer): Promise<string> {
    const reply = await this.upload("/api/documents", filename, data);
    const id = reply.body.document.id as string;
    await this.settled(id);
    return id;
  }

  ask(question: string, conversationId?: string): Promise<Reply> {
    return this.post("/api/chat", { question, conversationId });
  }

  async documents(): Promise<DocumentSummary[]> {
    return (await this.get("/api/documents")).body.documents as DocumentSummary[];
  }

  /** Waits until a document has nothing left in the queue, then returns it. */
  async settled(documentId: string, timeoutMs = 20_000): Promise<DocumentSummary> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const doc = (await this.documents()).find((d) => d.id === documentId);
      if (!doc) throw new Error("document disappeared while waiting");
      if (!doc.pending || doc.pending.status === "failed") return doc;
      if (Date.now() > deadline) throw new Error("timed out waiting for ingestion");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
