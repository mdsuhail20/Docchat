import { createHash, randomBytes } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { createSession, deleteSession, findUserBySessionTokenHash } from "../db/sessions.js";
import type { User } from "../db/users.js";
import { HttpError } from "../http/errors.js";

export const SESSION_COOKIE = "sid";
const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function cookieOptions(config: Config) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    // Secure whenever the site is served over HTTPS. Tied to the address and
    // not to NODE_ENV, so the production build also works on http://localhost.
    secure: config.WEB_ORIGIN.startsWith("https://"),
    path: "/",
  };
}

export async function startSession(
  db: Db,
  config: Config,
  res: Response,
  userId: string,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await createSession(db, userId, hashToken(token), new Date(Date.now() + SESSION_MS));
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(config), maxAge: SESSION_MS });
}

export async function endSession(
  db: Db,
  config: Config,
  req: Request,
  res: Response,
): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await deleteSession(db, hashToken(token));
  res.clearCookie(SESSION_COOKIE, cookieOptions(config));
}

/** Rejects the request with 401 unless it carries a valid session cookie. */
export function requireAuth(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = token ? await findUserBySessionTokenHash(db, hashToken(token)) : null;
    if (!user) throw new HttpError(401, "Not signed in");
    res.locals.user = user;
    next();
  };
}

/** The signed-in user. Only call in handlers that run after requireAuth. */
export function currentUser(res: Response): User {
  const user = res.locals.user as User | undefined;
  if (!user) throw new Error("currentUser called on a route without requireAuth");
  return user;
}
