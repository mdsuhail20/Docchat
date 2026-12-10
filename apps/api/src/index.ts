import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { deleteExpiredSessions } from "./db/sessions.js";
import { startWorker } from "./ingest/worker.js";
import { createGeminiChatModel } from "./llm/chat.js";
import { createLocalEmbedder } from "./llm/embeddings.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);

const applied = await migrate(db);
if (applied.length > 0) console.log(`applied migrations: ${applied.join(", ")}`);

await deleteExpiredSessions(db);
setInterval(() => void deleteExpiredSessions(db).catch(() => undefined), 60 * 60 * 1000).unref();

const embedder = createLocalEmbedder();
startWorker(db, embedder);

const chatModel = config.LLM_API_KEY
  ? createGeminiChatModel({
      apiKey: config.LLM_API_KEY,
      model: config.LLM_MODEL,
      fastModel: config.LLM_FAST_MODEL,
    })
  : null;
if (!chatModel) console.warn("LLM_API_KEY is not set: uploads work, but questions cannot be answered.");

createApp(db, config, { embedder, chatModel }).listen(config.PORT, () => {
  console.log(`api listening on http://localhost:${config.PORT}`);
});
