import express, { type Express } from "express";
import { authRouter } from "./auth/routes.js";
import { chatRouter } from "./chat/routes.js";
import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";
import { documentsRouter } from "./documents/routes.js";
import { errorHandler, HttpError } from "./http/errors.js";
import type { ChatModel } from "./llm/chat.js";
import type { Embedder } from "./llm/embeddings.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface AppDeps {
  embedder: Embedder;
  /** Null when no model key is configured. */
  chatModel: ChatModel | null;
}

export function createApp(db: Db, config: Config, deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  // In production the API sits behind the host's proxy; trust one hop so req.ip is the caller.
  if (config.NODE_ENV === "production") app.set("trust proxy", 1);

  // Cross-site request forgery defence, on top of the SameSite=Lax cookie:
  // a browser always sends Origin on cross-site state-changing requests.
  app.use((req, _res, next) => {
    const origin = req.headers.origin;
    if (!SAFE_METHODS.has(req.method) && origin && origin !== config.WEB_ORIGIN) {
      throw new HttpError(403, "Request came from an unexpected origin");
    }
    next();
  });

  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.use("/api/auth", authRouter(db, config));
  app.use("/api/documents", documentsRouter(db));
  app.use("/api/chat", chatRouter({ db, ...deps }));

  app.use("/api", (_req, _res) => {
    throw new HttpError(404, "Not found");
  });

  app.use(errorHandler);
  return app;
}
