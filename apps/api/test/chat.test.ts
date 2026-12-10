import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { ChatMessage } from "../src/db/chat.js";
import { searchPassages } from "../src/db/search.js";
import { contractPdf, longTablePdf, reportPdf } from "./fixtures.js";
import { Client, fakeEmbedder, resetData, startTestApp, type TestApp } from "./helpers.js";

let app: TestApp;

before(async () => {
  app = await startTestApp();
});
beforeEach(async () => {
  app.startWorker();
  app.chat.reset();
  await resetData(app.db);
});
after(async () => {
  await app.close();
});

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const result = await app.db.query<{ count: string }>(`select count(*) from ${sql}`, params);
  return Number(result.rows[0]?.count ?? 0);
}

/** Makes the model answer by quoting the table row for North from whichever passage has it. */
function answerWithNorthRow(): void {
  app.chat.respond = (_question, passages) => {
    const index = passages.findIndex((passage) => passage.content.includes("North | 1,200"));
    const row = /North \| 1,200 \| [\d,]+ \| 12\.5%/.exec(passages[index]?.content ?? "")?.[0] ?? "";
    const figure = row.split(" | ")[2] ?? "";
    return {
      found: true,
      segments: [{ text: `North revenue in Q2 2026 was ${figure}.`, citations: [{ passage: index + 1, quote: row }] }],
    };
  };
}

function lastAnswer(body: { conversation: { messages: ChatMessage[] } }): ChatMessage {
  return body.conversation.messages.at(-1) as ChatMessage;
}

test("chat needs a session", async () => {
  const anonymous = new Client(app.baseUrl);
  assert.equal((await anonymous.ask("hello")).status, 401);
  assert.equal((await anonymous.get("/api/chat/latest")).status, 401);
});

test("an answer comes back with the checked quote, the document, its version, and the page", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const docId = await ada.addDocument("report.pdf", await reportPdf());
  answerWithNorthRow();

  const reply = await ada.ask("What was North revenue in Q2 2026?");
  assert.equal(reply.status, 200);
  const messages = reply.body.conversation.messages as ChatMessage[];
  assert.deepEqual(messages.map((m) => [m.role, m.kind]), [["user", "question"], ["assistant", "answered"]]);

  const answer = lastAnswer(reply.body);
  assert.equal(answer.segments?.[0]?.text, "North revenue in Q2 2026 was 1,350.");
  assert.deepEqual(answer.segments?.[0]?.citations, [
    {
      documentId: docId,
      documentTitle: "report.pdf",
      versionNo: 1,
      pageStart: 1,
      pageEnd: 1,
      heading: "Quarterly Report",
      quote: "North | 1,200 | 1,350 | 12.5%",
    },
  ]);

  // It is there again after a reload.
  const latest = await ada.get("/api/chat/latest");
  assert.deepEqual(latest.body.conversation, reply.body.conversation);
});

test("when the documents do not hold the answer, the reply says so and cites nothing", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await ada.addDocument("report.pdf", await reportPdf());

  const reply = await ada.ask("Who is the chief executive?");
  const answer = lastAnswer(reply.body);
  assert.equal(answer.kind, "not_found");
  assert.match(answer.content, /couldn't find/);
  assert.equal(answer.segments, null);
  assert.equal(await count("message_citations"), 0);
});

test("a draft whose quote is not in the document is never shown", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await ada.addDocument("report.pdf", await reportPdf());
  app.chat.respond = () => ({
    found: true,
    segments: [{ text: "North revenue in Q2 2026 was 2,000.", citations: [{ passage: 1, quote: "North | 1,200 | 2,000 | 12.5%" }] }],
  });

  const answer = lastAnswer((await ada.ask("What was North revenue in Q2 2026?")).body);
  assert.equal(answer.kind, "not_found");
  assert.ok(!answer.content.includes("2,000"));
  assert.equal(await count("messages where content like '%2,000%' and role = 'assistant'"), 0);
});

test("with no documents ready, the model is not called at all", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const answer = lastAnswer((await ada.ask("What was North revenue?")).body);
  assert.equal(answer.kind, "not_found");
  assert.match(answer.content, /don't have any documents ready/);
  assert.equal(app.chat.answerCalls.length, 0);
});

test("the model is only ever shown the asking user's passages", async () => {
  const ada = new Client(app.baseUrl);
  const bob = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await bob.signUp("bob@example.com");
  const adaDoc = await ada.addDocument("report.pdf", await reportPdf("1,350"));
  const bobDoc = await bob.addDocument("report.pdf", await reportPdf("7,777"));
  answerWithNorthRow();

  const bobAnswer = lastAnswer((await bob.ask("What was North revenue in Q2 2026?")).body);
  const shownToModel = app.chat.answerCalls.at(-1)?.passages ?? [];
  assert.ok(shownToModel.length > 0);
  assert.ok(shownToModel.every((passage) => passage.documentId === bobDoc));
  assert.ok(!shownToModel.some((passage) => passage.content.includes("1,350")));
  assert.match(bobAnswer.content, /7,777/);

  const adaAnswer = lastAnswer((await ada.ask("What was North revenue in Q2 2026?")).body);
  assert.ok((app.chat.answerCalls.at(-1)?.passages ?? []).every((passage) => passage.documentId === adaDoc));
  assert.match(adaAnswer.content, /1,350/);

  // Conversations are private too.
  const adaConversation = (await ada.get("/api/chat/latest")).body.conversation.id as string;
  assert.equal((await bob.ask("And the south?", adaConversation)).status, 404);
  assert.equal((await bob.delete(`/api/chat/${adaConversation}`)).status, 404);
  assert.notEqual((await bob.get("/api/chat/latest")).body.conversation.id, adaConversation);
});

test("a rare code in the question finds its passage among many look-alike passages", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  // About 40 passages of the same table, which all contain the words "unit" and "price".
  await ada.addDocument("price-list.pdf", await longTablePdf(1200));
  await ada.addDocument("report.pdf", await reportPdf());
  await ada.addDocument("contract.pdf", await contractPdf());
  const userId = (await app.db.query<{ id: string }>("select id from users where email = $1", ["ada@example.com"])).rows[0]?.id;
  assert.ok(userId);

  // Make the meaning search as unhelpful as it can be: the query vector points
  // directly away from the wanted passage, so that passage is the farthest of
  // all and is missing from the meaning search's list. Only the keyword search
  // can find the row.
  const wanted = (
    await app.db.query<{ content: string }>("select content from chunks where user_id = $1 and content like $2", [
      userId,
      "%SKU-1837 |%",
    ])
  ).rows[0]?.content;
  assert.ok(wanted);
  const unhelpful = (await fakeEmbedder.embedQuery(wanted)).map((value) => -value);
  const passages = await searchPassages(app.db, userId, "What is the unit price of SKU-1837?", unhelpful);
  assert.equal(passages.length, 8);
  assert.ok(
    passages.some((passage) => passage.content.includes("SKU-1837 |")),
    "the one passage containing the code must reach the model, not be lost among passages that only share common words",
  );
});

test("after a new version is ready, answers come only from it", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const docId = await ada.addDocument("report.pdf", await reportPdf("1,350"));
  answerWithNorthRow();
  const first = await ada.ask("What was North revenue in Q2 2026?");
  assert.match(lastAnswer(first.body).content, /1,350/);

  await ada.upload(`/api/documents/${docId}/versions`, "report.pdf", await reportPdf("1,475"));
  await ada.settled(docId);

  const second = await ada.ask("What was North revenue in Q2 2026?", first.body.conversation.id);
  const shown = app.chat.answerCalls.at(-1)?.passages ?? [];
  assert.ok(shown.every((passage) => passage.versionNo === 2));
  assert.ok(!shown.some((passage) => passage.content.includes("1,350")), "no passage of the old version is retrieved");
  const answer = lastAnswer(second.body);
  assert.match(answer.content, /1,475/);
  assert.equal(answer.segments?.[0]?.citations[0]?.versionNo, 2);

  // The earlier answer stays in the history, marked with the version it came from.
  const earlier = (second.body.conversation.messages as ChatMessage[])[1];
  assert.equal(earlier?.segments?.[0]?.citations[0]?.versionNo, 1);
});

test("a follow-up is rewritten for search, but the answer is written from fresh passages only", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await ada.addDocument("report.pdf", await reportPdf());
  answerWithNorthRow();
  const first = await ada.ask("What was North revenue in Q2 2026?");
  assert.equal(app.chat.rewriteCalls.length, 0, "a first question needs no rewriting");

  app.chat.rewrite = () => "What was South revenue in Q2 2026?";
  await ada.ask("And the south?", first.body.conversation.id);
  assert.equal(app.chat.rewriteCalls.length, 1);
  assert.equal(app.chat.rewriteCalls[0]?.history.length, 2);
  assert.equal(app.chat.answerCalls.at(-1)?.question, "What was South revenue in Q2 2026?");
});

test("deleting a document erases every answer that quoted it", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const docId = await ada.addDocument("report.pdf", await reportPdf());
  answerWithNorthRow();
  await ada.ask("What was North revenue in Q2 2026?");
  assert.equal(await count("message_citations"), 1);

  assert.equal((await ada.delete(`/api/documents/${docId}`)).status, 200);

  const conversation = (await ada.get("/api/chat/latest")).body.conversation;
  const answer = lastAnswer({ conversation });
  assert.equal(answer.kind, "removed");
  assert.equal(answer.content, "");
  assert.equal(answer.segments, null);
  assert.equal(await count("message_citations"), 0);
  // Nothing taken from the document is left anywhere in the answers.
  assert.equal(await count("messages where role = 'assistant' and (content like '%1,350%' or segments::text like '%1,350%')"), 0);
  assert.equal(await count("chunks"), 0);

  // A removed answer is not fed back in as history either.
  const docId2 = await ada.addDocument("other.pdf", await reportPdf("1,475"));
  assert.ok(docId2);
  await ada.ask("And now?", conversation.id);
  const history = app.chat.rewriteCalls.at(-1)?.history ?? [];
  assert.ok(!history.some((turn) => turn.text.includes("1,350")));
});

test("when the model is unavailable the user is told, and nothing is stored", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await ada.addDocument("report.pdf", await reportPdf());
  const { ModelUnavailableError } = await import("../src/llm/chat.js");
  app.chat.respond = () => {
    throw new ModelUnavailableError();
  };

  const reply = await ada.ask("What was North revenue in Q2 2026?");
  assert.equal(reply.status, 503);
  assert.match(reply.body.error, /busy/);
  assert.equal(await count("messages"), 0);
});

test("questions are validated", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  assert.equal((await ada.ask("   ")).status, 400);
  assert.equal((await ada.ask("x".repeat(2001))).status, 400);
  assert.equal((await ada.post("/api/chat", { question: "hi", conversationId: "not-a-uuid" })).status, 400);
});

test("deleting the account removes every trace of the user", async () => {
  const ada = new Client(app.baseUrl);
  const bob = new Client(app.baseUrl);
  const adaId = await ada.signUp("ada@example.com");
  await bob.signUp("bob@example.com");
  await ada.addDocument("report.pdf", await reportPdf());
  await bob.addDocument("report.pdf", await reportPdf());
  answerWithNorthRow();
  await ada.ask("What was North revenue in Q2 2026?");

  const wrong = await ada.request("DELETE", "/api/auth/account", { password: "not the password" });
  assert.equal(wrong.status, 403);
  assert.equal(await count("users"), 2);

  const gone = await ada.request("DELETE", "/api/auth/account", { password: "correct horse battery" });
  assert.equal(gone.status, 200);
  assert.equal((await ada.get("/api/auth/me")).status, 401);

  for (const table of ["sessions", "documents", "document_versions", "chunks", "conversations", "messages", "message_citations"]) {
    assert.equal(await count(`${table} where user_id = $1`, [adaId]), 0, table);
  }
  assert.equal(await count("users where id = $1", [adaId]), 0);
  // Bob is untouched.
  assert.equal((await bob.documents()).length, 1);
  assert.ok((await count("chunks")) > 0);
});
