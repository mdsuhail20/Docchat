import { Router } from "express";
import { z } from "zod";
import { currentUser, requireAuth } from "../auth/session.js";
import {
  countRecentQuestions,
  deleteConversation,
  getConversation,
  getLatestConversation,
  saveExchange,
} from "../db/chat.js";
import type { Db } from "../db/pool.js";
import { hasSearchableDocuments, searchPassages } from "../db/search.js";
import { HttpError } from "../http/errors.js";
import { ModelUnavailableError, type ChatModel, type Turn } from "../llm/chat.js";
import type { Embedder } from "../llm/embeddings.js";
import { verifyAnswer, type VerifiedAnswer } from "./verify.js";

export const MAX_QUESTIONS_PER_DAY = 100;
/** Earlier turns shown to the model that rewrites a follow-up question. */
const HISTORY_TURNS = 6;

export const NOT_FOUND_TEXT = "I couldn't find an answer to that in your documents.";
export const NO_DOCUMENTS_TEXT =
  "You don't have any documents ready yet. Upload one, wait until it shows as ready, and ask again.";

const askBody = z.object({
  conversationId: z.uuid().nullish(),
  question: z
    .string({ error: "Type a question" })
    .trim()
    .min(1, "Type a question")
    .max(2000, "That question is too long. Keep it under 2,000 characters."),
});

export interface ChatDeps {
  db: Db;
  embedder: Embedder;
  /** Null when no model key is configured; asking then returns a clear error. */
  chatModel: ChatModel | null;
}

export function chatRouter({ db, embedder, chatModel }: ChatDeps): Router {
  const router = Router();
  router.use(requireAuth(db));

  router.get("/latest", async (_req, res) => {
    res.json({ conversation: await getLatestConversation(db, currentUser(res).id) });
  });

  router.delete("/:id", async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success || !(await deleteConversation(db, currentUser(res).id, id.data))) {
      throw new HttpError(404, "Conversation not found");
    }
    res.json({ ok: true });
  });

  router.post("/", async (req, res) => {
    const user = currentUser(res);
    const body = askBody.parse(req.body);
    const conversationId = body.conversationId ?? null;

    if (!chatModel) throw new HttpError(503, "Answering is not set up on this server yet.");
    if ((await countRecentQuestions(db, user.id)) >= MAX_QUESTIONS_PER_DAY) {
      throw new HttpError(429, `You have reached the limit of ${MAX_QUESTIONS_PER_DAY} questions per day.`);
    }

    let history: Turn[] = [];
    if (conversationId) {
      const conversation = await getConversation(db, user.id, conversationId);
      if (!conversation) throw new HttpError(404, "Conversation not found");
      history = conversation.messages
        .filter((message) => message.kind === "question" || message.kind === "answered")
        .slice(-HISTORY_TURNS)
        .map((message) => ({ role: message.role, text: message.content }));
    }

    // How long each step took, for the server log. Only names and durations
    // are recorded: never the question, the passages, or the answer.
    const timings: string[] = [];
    let step = "start";
    const timed = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
      step = name;
      const began = Date.now();
      try {
        return await work();
      } finally {
        timings.push(`${name}=${Date.now() - began}ms`);
      }
    };
    const slow = setTimeout(() => console.error(`chat: still running after 20s, in step "${step}"`), 20_000);

    let answer: VerifiedAnswer;
    let answerText: string;
    try {
      if (!(await hasSearchableDocuments(db, user.id))) {
        answer = { kind: "not_found", segments: [], removedCount: 0 };
        answerText = NO_DOCUMENTS_TEXT;
      } else {
        // Earlier turns are used only to make the question self-contained.
        // The answer itself is written from freshly retrieved passages and
        // nothing else, so it can never repeat a fact from a replaced version
        // or a deleted document that happens to be in the chat history.
        const standalone =
          history.length > 0
            ? await timed("rewrite", () => chatModel.rewriteQuestion(history, body.question).catch(() => body.question))
            : body.question;
        const queryEmbedding = await timed("embed", () => embedder.embedQuery(standalone));
        const passages = await timed("search", () => searchPassages(db, user.id, standalone, queryEmbedding));
        answer =
          passages.length === 0
            ? { kind: "not_found", segments: [], removedCount: 0 }
            : verifyAnswer(
                await timed("model", () => chatModel.answer(standalone, passages)),
                passages,
                `${body.question} ${standalone}`,
              );
        answerText =
          answer.kind === "answered" ? answer.segments.map((segment) => segment.text).join(" ") : NOT_FOUND_TEXT;
      }
    } catch (error) {
      console.error(`chat: failed in step "${step}" (${timings.join(" ")})`);
      if (error instanceof ModelUnavailableError) throw new HttpError(503, error.message);
      throw error;
    } finally {
      clearTimeout(slow);
    }
    console.log(`chat: ${answer.kind} (${timings.join(" ")})`);

    const savedId = await saveExchange(db, user.id, conversationId, body.question, answer, answerText);
    if (!savedId) throw new HttpError(404, "Conversation not found");
    res.json({ conversation: await getConversation(db, user.id, savedId) });
  });

  return router;
}
