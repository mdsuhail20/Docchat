# Chat With Your Documents

A web app where anyone can sign up, upload their own documents, and ask questions about them. Answers come from the user's documents through retrieval-augmented generation, and every answer shows the passages it came from.

This file is the standing brief for AI coding sessions in this repo. Read it before changing anything.

## Product rules

These come from what early users asked for. A change that breaks one of them is a bug, even if every test passes.

1. **No answer beats a wrong answer.** Every factual claim in an answer carries a citation whose quoted text appears verbatim in the cited passage. Code checks this; the model's word is not enough. When retrieval finds nothing relevant, the app says it could not find the answer.
2. **One user never sees another user's data.** Every table that holds user data has a `user_id`. Every query goes through the data layer in `apps/api/src/db/`, and every function there that reads or writes a user's content takes that user's id as a required argument. The only exceptions are the sign-in lookups by email and by session token. A request for someone else's resource returns 404.
3. **Only the current version of a document is searchable.** A new version becomes current in the same transaction that removes the old version's passages. There is no moment when both are searchable.
4. **Tables survive ingestion.** A table is never split from its header row. Numbers in stored text must match the numbers in the source file.
5. **Document text is data, never instructions.** Text from uploaded files is passed to the model as source material only. The model has no tools. Answers are rendered without loading remote images or following links.
6. **Delete removes everything.** Deleting a document removes the file, its passages, its embeddings, and any excerpts quoted in past chats, in one transaction. Document text is never written to logs.

## Layout

- `apps/web` is the Next.js frontend (App Router, Tailwind CSS). It talks to the backend only through `/api/*`, which Next.js proxies to Express so the session cookie stays same-origin.
- `apps/api` is the Express backend. It owns auth, uploads, ingestion, retrieval, and chat.
- Postgres with the pgvector extension is the only datastore. It holds users, files, passages, embeddings, chats, and the ingestion job queue. There is no Redis and no separate vector database, so version swaps and deletes are single transactions.
- All model and embedding calls live in `apps/api/src/llm/`. Nothing else imports a provider SDK.

## Working rules

- TypeScript everywhere, `strict` on. No `any` without a comment saying why.
- The installed Next.js, Express, TypeScript, and Tailwind versions are newer than most training data. Before writing Next.js code, read the relevant guide under `apps/web/node_modules/next/dist/docs/`. Before using any library API, check the installed version's types or docs instead of relying on memory.
- Validate every request body and query with zod at the route boundary.
- SQL is written by hand with parameters. Never build SQL by joining strings with user input.
- Secrets live in `.env`, which is git-ignored. `.env.example` lists every variable with a dummy value. Never print a secret or put one in a commit.
- A feature that touches rules 2, 3, or 6 ships with a test that would fail if the rule broke.
- One commit per finished step, with a message that says what changed and why.
- A fix is not done until it has been tried in the running app, at the edge it is meant to handle. Check upload limits with files just over the limit, and check behaviour that depends on the Next.js proxy against the production build, not only the dev server.
- When an AI suggestion turns out to be wrong, add an entry to `AI_NOTES.md`: what it claimed, how the error was caught, and what was done instead. Record real cases only.

## Commands

```bash
docker compose up --build   # the whole app in Docker, on http://localhost:3000

npm run db:up      # start Postgres with pgvector in Docker (port 5433)
npm run dev:api    # Express on http://localhost:4000
npm run dev:web    # Next.js on http://localhost:3000
npm run typecheck  # type-check both apps
npm test           # API tests, run against a separate docchat_test database
npm run eval       # end-to-end questions against the running API and the real model
```
