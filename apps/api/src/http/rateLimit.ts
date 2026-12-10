import type { Request, RequestHandler } from "express";
import { HttpError } from "./errors.js";

interface Options {
  /** How many requests one key may make per window. */
  limit: number;
  windowMs: number;
  key: (req: Request) => string;
}

/**
 * Fixed-window limiter held in memory. Good for one API instance; with several
 * instances the counters would need to move to Postgres.
 */
export function rateLimit({ limit, windowMs, key }: Options): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of hits) if (entry.resetAt <= now) hits.delete(k);
  }, windowMs);
  sweep.unref();

  return (req, res, next) => {
    const now = Date.now();
    const k = key(req);
    const entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      hits.set(k, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > limit) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      throw new HttpError(429, "Too many attempts. Please wait a few minutes and try again.");
    }
    next();
  };
}
