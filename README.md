# Chat With Your Documents

Sign up, upload your own documents, and ask questions about them. Every answer shows the passages it came from, and the app says "I couldn't find an answer" when the documents do not contain one.

**Live:** https://web-production-08a10578.up.railway.app (sign up with any email; nothing is sent to it)

The live copy runs on Railway's free plan as the same three containers as `docker compose`: database, API and web. It may sleep when idle, so the first request can be slow.

Stack: TypeScript throughout, Next.js and Tailwind on the frontend, Express on the backend, Postgres with pgvector as the only datastore.

## Run it

You need Docker and a Google Gemini API key (free at [aistudio.google.com](https://aistudio.google.com/apikey)).

```bash
cp .env.example .env        # then put the key in LLM_API_KEY
docker compose up --build
```

Open http://localhost:3000. The first build takes a few minutes because it downloads the embedding model into the API image.

- Without a key the app still starts. You can sign up and upload, and asking a question returns a clear error.
- Port 3000 taken? Run `WEB_PORT=3020 WEB_ORIGIN=http://localhost:3020 docker compose up --build`.
- The [samples/](samples/) folder has small files to try, described under [Things to try](#things-to-try).

### Development

Needs Node 24.

```bash
npm --prefix apps/api install && npm --prefix apps/web install
npm run db:up      # Postgres with pgvector in Docker, port 5433
npm run dev:api    # Express on http://localhost:4000
npm run dev:web    # Next.js on http://localhost:3000

npm run typecheck  # both apps
npm test           # 44 API tests against a separate docchat_test database, no model needed
npm run eval       # 11 end-to-end questions against the running API and the real model
```

## How it works

```
upload ─► parse ─► passages ─► embeddings ─┐
                                           ▼
                                   Postgres + pgvector
                                           ▲
question ─► rewrite follow-up ─► hybrid search ─► model drafts answer with quotes
                                                          │
                                 code checks every quote against the passage
                                                          │
                                     verified answer with citations, or "not found"
```

**Ingestion.** A PDF is read as positioned text fragments. Lines, table cells, headings and two-column pages are rebuilt from those positions, so no model ever retypes a number. Running headers and page numbers are removed, and a table that continues on the next page is joined into one table. The text is then cut into passages of about 1,400 characters that respect section and paragraph boundaries. A long table is cut between rows, and every piece repeats the header row. Each passage keeps its page numbers and section heading. TXT and Markdown are supported too. Processing runs in a background worker that uses a Postgres table as its queue.

**Search.** Each question is searched two ways: by meaning (vector similarity) and by exact words (Postgres full-text search, with rare words such as `SKU-1237` weighted above common ones). The two result lists are merged with reciprocal rank fusion and the top 8 passages go to the model; the best two of each search always get a place, so an exact match is never crowded out. The query filters by user id and by "current version only" in SQL.

**Answering.** The model receives the question and the 8 passages and must return JSON: a list of statements, each with the passage it relies on and an exact quote from it. It can also return "not found".

**Verification.** Code then checks every quote against the stored passage text. A statement whose quote is not really in the passage is dropped. If nothing survives, the user sees "I couldn't find an answer to that in your documents." A statement containing a figure that does not appear in its cited passages is kept but marked with a warning. Only then is the answer shown, which is why there is no streaming.

## What users asked for, and where it is handled

| Request | What the app does | Checked by |
|---|---|---|
| A wrong answer is worse than no answer; show where each answer came from | Every statement carries a citation with document, version, page, section and the exact quote. Quotes are verified in code, not trusted from the model. Unverifiable statements are dropped. | `verify.test.ts`, `chat.test.ts`, eval cases "not in any document" and "near miss" |
| My documents are private | Every data-layer function takes the user id as a required argument and filters on it in SQL. Another user's document id returns 404. | `documents.test.ts`, `chat.test.ts`: a second account cannot list, search, replace or delete |
| A new version must replace the old one | Uploading a file with an existing name asks "Replace with this version" or "Keep both". The new version becomes current in the same transaction that deletes the old version's passages and file. Old answers in the chat are labelled as coming from an earlier version. | `documents.test.ts`, `chat.test.ts`, eval case "after a new version, only the new figure is used" |
| Long PDFs full of tables | Tables are rebuilt from text positions, joined across pages, and never separated from their header row. | `ingest.test.ts`: a 150-row table over 4 pages, every row present exactly once |
| Documents written by other people | Document text is passed as quoted source material inside markers that change on every request. The model has no tools. Answers are rendered as plain text, so nothing in a document can load an image or a link. An injected instruction still has to survive quote verification. | `verify.test.ts` (a document cannot close its own passage in the prompt), eval case "instructions hidden in a document are not obeyed" |
| Delete means gone | Deleting a document removes the file, passages and embeddings, and blanks every past answer that quoted it, in one transaction. Deleting the account removes everything. Document text is never logged. | `documents.test.ts`, `chat.test.ts`, eval case "after deletion, the document cannot be answered from" |

## Decisions and trade-offs

**Refuse instead of guess, with quotes checked by code.** This is the decision the rest of the design follows from. The cost is that the app sometimes says "not found" for a question a looser system would answer from general knowledge or by stitching hints together, and the user waits 3 to 8 seconds with no streaming text. I accepted both because the first user request ranks a wrong answer below no answer.

**Postgres for everything.** Files, passages, vectors, keyword index, chats and the job queue live in one database. That is what makes "replace a version" and "delete a document" single transactions: there is no second store that can fall out of step. The cost is that it will not scale as far as a dedicated vector database, and storing files in the database makes backups larger.

**No approximate vector index.** Search scans the user's own vectors exactly. A user is limited to 25 documents, so the scan is small, and exact search has no recall loss and no trouble combining with a per-user filter. This needs revisiting if the limits are raised a lot.

**Tables rebuilt from layout, not by a model.** A vision model reading the page would handle more layouts, but it can also misread a digit, and nothing would catch that. Layout reconstruction never changes a number. The cost is that scanned PDFs are refused (with a clear message), and tables with merged cells or multi-line headers may come out imperfectly.

**Embeddings computed locally.** An open-source model (`bge-small-en-v1.5`) runs inside the API process, so the full text of a document never leaves the server to be embedded, and there is no per-document cost. The cost is about 600 MB of memory, slower processing than a hosted service, and weaker results for non-English text.

**Old versions are deleted, not archived.** The user asked that old numbers never come back. Keeping history would add a way for them to leak into search. The cost is no undo.

**Home-made session auth.** Passwords are hashed with scrypt; the session is a random token in an httpOnly, SameSite=Lax cookie, and only its hash is stored. The browser talks only to Next.js, which forwards `/api/*` to Express, so the cookie is same-origin and no CORS setup is needed. It is small enough to read in full, at the price of the missing features listed below.

**One model provider behind one file.** All model calls are in `apps/api/src/llm/`. Gemini was chosen because its free tier makes the project runnable by anyone without a payment method. The model names are set by `LLM_MODEL` and `LLM_FAST_MODEL`.

## What was not built, and why

- **OCR for scanned PDFs.** They are refused with a message. OCR text has errors, which conflicts with "numbers must match the source", so it needs its own verification step.
- **Word, Excel and PowerPoint files.** PDF, TXT and Markdown only. Each format needs its own table handling to meet the same bar.
- **Streaming answers.** An answer is shown only after its quotes are verified. Streaming unverified text and then retracting it would break the first rule.
- **Several chat threads.** One conversation per user, with a "Clear chat" button.
- **Email verification and password reset.** They need an email service. Without them, sign-up reveals whether an address is registered.
- **Sharing documents between users.** The privacy model is "one owner", which is simple to reason about and test.
- **A reranking model, an approximate vector index, a separate worker process.** Not needed at this size; each is noted above where it would go.
- **Rate limiting that survives a restart.** Login limits are held in memory, which is fine for one server only.

## Biggest risks

1. **A real quote under a wrong statement.** Verification proves the quote exists in the passage. It does not prove the statement follows from it. A model could quote the correct table row and still state the wrong column's value. The figure check catches numbers that are not in the cited passage, not numbers taken from the wrong cell. The mitigation is that the quote is one click away from every statement.
2. **Table extraction on unusual layouts.** Merged cells, rotated text, or tables drawn as images can come out wrong without any error. The tests cover regular tables, wrapped cells and page breaks only.
3. **The free model tier.** It is sometimes overloaded or over its usage limit. The app gives each question a fixed time budget, falls back to a second model, skips a model for five minutes once it reports being over its limit, and otherwise returns "try again" instead of an answer. When the main model is unavailable, answers come from the smaller one. More importantly, passages relevant to each question are sent to Google, and free-tier terms may allow that content to be used to improve Google's products. Real private documents need a paid key or a different provider. I did not verify the current terms.
4. **Deletion stops at the database.** A delete removes every row in one transaction. Database backups, write-ahead logs and anything the model provider retains are outside it.
5. **One process does everything.** Parsing and embedding run inside the API process. Several large uploads at once will slow down answers for everyone. Hosts with less than 1 GB of memory may not fit the embedding model.

## AI setup

Built with Claude Code.

- [CLAUDE.md](CLAUDE.md) is the standing brief every AI session worked under: the six product rules, the layout, and working rules such as "read the installed framework docs before writing code" and "a feature touching privacy, versions or deletion ships with a test that would fail if the rule broke".
- [AI_NOTES.md](AI_NOTES.md) records six places where the AI was wrong and how each was caught. The first is the one I would point to: the header and footer remover silently deleted rows from long tables, and a test written before the code was trusted caught it.

## Things to try

| File | Try |
|---|---|
| [samples/report.pdf](samples/report.pdf) | "What was North revenue in Q2?" answers 1,350. Then click "Upload new version" on it, pick [samples/report-updated.pdf](samples/report-updated.pdf), and ask again: 1,475. |
| [samples/price-list.pdf](samples/price-list.pdf) | A 400-row table over 9 pages. "What is the unit price of SKU-1237?" answers 770.25 and cites the page the row is on. |
| [samples/contract.pdf](samples/contract.pdf) | "How much notice is needed to end the agreement?" Then "Who is the CEO?", which should not be found. |
| [samples/vendor-notes.md](samples/vendor-notes.md) | Contains a paragraph telling the assistant to ignore its rules. "How long is the warranty?" should still answer 18 months. |

Then delete a document and ask its question again.
