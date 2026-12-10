import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { blankPdf, reportPdf } from "./fixtures.js";
import { Client, resetData, startTestApp, type TestApp } from "./helpers.js";

let app: TestApp;

before(async () => {
  app = await startTestApp();
});
beforeEach(async () => {
  app.startWorker();
  await resetData(app.db);
});
after(async () => {
  await app.close();
});

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const result = await app.db.query<{ count: string }>(`select count(*) from ${sql}`, params);
  return Number(result.rows[0]?.count ?? 0);
}

test("documents need a session", async () => {
  const anonymous = new Client(app.baseUrl);
  assert.equal((await anonymous.get("/api/documents")).status, 401);
  assert.equal((await anonymous.upload("/api/documents", "a.pdf", await reportPdf())).status, 401);
});

test("an uploaded PDF is processed and becomes searchable passages owned by the uploader", async () => {
  const ada = new Client(app.baseUrl);
  const adaId = await ada.signUp("ada@example.com");

  const upload = await ada.upload("/api/documents", "report.pdf", await reportPdf());
  assert.equal(upload.status, 201);
  assert.equal(upload.body.document.title, "report.pdf");
  assert.equal(upload.body.document.current, null);
  assert.equal(upload.body.document.pending.status, "queued");

  const doc = await ada.settled(upload.body.document.id);
  assert.equal(doc.pending, null);
  assert.equal(doc.current?.versionNo, 1);
  assert.equal(doc.current?.pageCount, 1);
  assert.ok((doc.current?.chunkCount ?? 0) >= 1);

  const chunks = await app.db.query<{ user_id: string; content: string; page_start: number }>(
    "select user_id, content, page_start from chunks where document_id = $1",
    [doc.id],
  );
  assert.equal(chunks.rowCount, doc.current?.chunkCount);
  assert.ok(chunks.rows.every((row) => row.user_id === adaId));
  assert.ok(chunks.rows.some((row) => row.content.includes("North | 1,200 | 1,350 | 12.5%")));
  assert.equal(chunks.rows[0]?.page_start, 1);
});

test("one user cannot see, replace, or delete another user's document", async () => {
  const ada = new Client(app.baseUrl);
  const bob = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const bobId = await bob.signUp("bob@example.com");

  const upload = await ada.upload("/api/documents", "report.pdf", await reportPdf());
  const docId = upload.body.document.id as string;
  await ada.settled(docId);

  assert.deepEqual(await bob.documents(), []);

  const replace = await bob.upload(`/api/documents/${docId}/versions`, "report.pdf", await reportPdf("9,999"));
  assert.equal(replace.status, 404);

  const remove = await bob.delete(`/api/documents/${docId}`);
  assert.equal(remove.status, 404);

  // Nothing of Bob's was attached to Ada's document, and Ada's document is untouched.
  assert.equal(await count("chunks where user_id = $1", [bobId]), 0);
  assert.equal(await count("document_versions where document_id = $1", [docId]), 1);
  assert.equal(await count("chunks where document_id = $1 and content like '%9,999%'", [docId]), 0);
  assert.equal((await ada.documents()).length, 1);

  // The same file name is not a "duplicate" across users.
  const bobsOwn = await bob.upload("/api/documents", "report.pdf", await reportPdf());
  assert.equal(bobsOwn.status, 201);
});

test("a new version replaces the old one completely, and only once it is ready", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const first = await ada.upload("/api/documents", "report.pdf", await reportPdf("1,350"));
  const docId = first.body.document.id as string;
  await ada.settled(docId);

  // Uploading a different file under the same name asks what the user means.
  const sameName = await ada.upload("/api/documents", "report.pdf", await reportPdf("1,475"));
  assert.equal(sameName.status, 409);
  assert.equal(sameName.body.code, "duplicate_name");
  assert.equal(sameName.body.documentId, docId);

  // While the new version waits in the queue, answers still come from the old one.
  await app.stopWorker();
  const second = await ada.upload(`/api/documents/${docId}/versions`, "report.pdf", await reportPdf("1,475"));
  assert.equal(second.status, 201);
  assert.equal(second.body.document.current.versionNo, 1);
  assert.equal(second.body.document.pending.versionNo, 2);
  const searchable = `chunks c join documents d on d.current_version_id = c.version_id where d.id = $1`;
  assert.ok((await count(`${searchable} and c.content like '%1,350%'`, [docId])) > 0);
  assert.equal(await count(`${searchable} and c.content like '%1,475%'`, [docId]), 0);

  // Once it is ready, the old version is gone: its passages, its file, its row.
  app.startWorker();
  const doc = await ada.settled(docId);
  assert.equal(doc.current?.versionNo, 2);
  assert.equal(doc.pending, null);
  assert.equal(await count("chunks where document_id = $1 and content like '%1,350%'", [docId]), 0);
  assert.ok((await count("chunks where document_id = $1 and content like '%1,475%'", [docId])) > 0);
  assert.equal(await count("document_versions where document_id = $1", [docId]), 1);
  assert.equal(
    await count("chunks c join documents d on d.id = c.document_id where c.version_id <> d.current_version_id"),
    0,
  );
});

test("uploading the identical file again changes nothing", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const pdf = await reportPdf();
  const first = await ada.upload("/api/documents", "report.pdf", pdf);
  await ada.settled(first.body.document.id);

  const again = await ada.upload("/api/documents", "report.pdf", pdf);
  assert.equal(again.status, 200);
  assert.equal(again.body.status, "unchanged");
  assert.equal(await count("document_versions"), 1);
});

test("the user can keep two different documents that share a name", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await ada.upload("/api/documents", "report.pdf", await reportPdf("1,350"));
  const other = await ada.upload("/api/documents", "report.pdf", await reportPdf("1,475"), {
    onDuplicate: "keep_both",
  });
  assert.equal(other.status, 201);
  assert.equal(other.body.document.title, "report (2).pdf");
  assert.equal((await ada.documents()).length, 2);
});

test("deleting a document removes its file, its versions, and every passage", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const upload = await ada.upload("/api/documents", "report.pdf", await reportPdf());
  const docId = upload.body.document.id as string;
  await ada.settled(docId);
  assert.ok((await count("chunks where document_id = $1", [docId])) > 0);

  assert.equal((await ada.delete(`/api/documents/${docId}`)).status, 200);

  assert.equal(await count("documents"), 0);
  assert.equal(await count("document_versions"), 0);
  assert.equal(await count("chunks"), 0);
  assert.deepEqual(await ada.documents(), []);
  assert.equal((await ada.delete(`/api/documents/${docId}`)).status, 404);
});

test("deleting a document while it is being processed leaves nothing behind", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  await app.stopWorker();
  const upload = await ada.upload("/api/documents", "report.pdf", await reportPdf());
  assert.equal((await ada.delete(`/api/documents/${upload.body.document.id}`)).status, 200);
  app.startWorker();
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await count("document_versions"), 0);
  assert.equal(await count("chunks"), 0);
});

test("unsupported and unreadable files are refused with a clear reason", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");

  const exe = await ada.upload("/api/documents", "setup.pdf", Buffer.from("MZ\u0000\u0000 program"));
  assert.equal(exe.status, 415);

  const empty = await ada.upload("/api/documents", "empty.txt", Buffer.alloc(0));
  assert.equal(empty.status, 400);

  // A scan has nothing to search. It fails visibly instead of showing as ready with no content.
  const scan = await ada.upload("/api/documents", "scan.pdf", await blankPdf());
  assert.equal(scan.status, 201);
  const doc = await ada.settled(scan.body.document.id);
  assert.equal(doc.current, null);
  assert.equal(doc.pending?.status, "failed");
  assert.match(doc.pending?.error ?? "", /no selectable text/);
  // The file of a failed upload is not kept.
  const kept = await app.db.query<{ bytes: number }>("select length(file) as bytes from document_versions");
  assert.equal(kept.rows[0]?.bytes, 0);
});

test("text files work and a path in the file name is ignored", async () => {
  const ada = new Client(app.baseUrl);
  await ada.signUp("ada@example.com");
  const notes = await ada.upload(
    "/api/documents",
    "../../etc/notes.md",
    Buffer.from("# Leave policy\n\nEmployees accrue two days of leave per month."),
  );
  assert.equal(notes.status, 201);
  assert.equal(notes.body.document.title, "notes.md");
  const doc = await ada.settled(notes.body.document.id);
  assert.equal(doc.current?.pageCount, null);
  assert.equal(doc.current?.chunkCount, 1);
});
