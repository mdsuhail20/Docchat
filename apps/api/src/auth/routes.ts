import { Router } from "express";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { createUser, deleteUser, findUserWithHashByEmail } from "../db/users.js";
import { HttpError } from "../http/errors.js";
import { rateLimit } from "../http/rateLimit.js";
import { dummyHash, hashPassword, verifyPassword } from "./password.js";
import { currentUser, endSession, requireAuth, startSession } from "./session.js";

const email = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .max(254, "Email is too long")
  .pipe(z.email("Enter a valid email address"));

const signupBody = z.object({
  email,
  password: z
    .string({ error: "Password is required" })
    .min(10, "Password must be at least 10 characters")
    .max(200, "Password must be at most 200 characters"),
});

const loginBody = z.object({
  email,
  password: z.string({ error: "Password is required" }).min(1, "Password is required").max(200),
});

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export function authRouter(db: Db, config: Config): Router {
  const router = Router();

  // Limits are skipped under test so the suite can sign up many users quickly.
  const limited = config.NODE_ENV !== "test";
  const signupLimit = rateLimit({
    limit: 20,
    windowMs: FIFTEEN_MINUTES,
    key: (req) => `signup:${req.ip}`,
  });
  // Keyed by address and email together, so one person guessing passwords is
  // slowed down without locking out everyone behind the same proxy.
  const loginLimit = rateLimit({
    limit: 10,
    windowMs: FIFTEEN_MINUTES,
    key: (req) => `login:${req.ip}:${String(req.body?.email ?? "").toLowerCase()}`,
  });

  router.post("/signup", ...(limited ? [signupLimit] : []), async (req, res) => {
    const body = signupBody.parse(req.body);
    const user = await createUser(db, body.email, await hashPassword(body.password));
    if (!user) throw new HttpError(409, "An account with this email already exists");
    await startSession(db, config, res, user.id);
    res.status(201).json({ user });
  });

  router.post("/login", ...(limited ? [loginLimit] : []), async (req, res) => {
    const body = loginBody.parse(req.body);
    const found = await findUserWithHashByEmail(db, body.email);
    const ok = await verifyPassword(body.password, found?.password_hash ?? (await dummyHash));
    if (!found || !ok) throw new HttpError(401, "Wrong email or password");
    await startSession(db, config, res, found.id);
    res.json({ user: { id: found.id, email: found.email } });
  });

  router.post("/logout", async (req, res) => {
    await endSession(db, config, req, res);
    res.json({ ok: true });
  });

  router.get("/me", requireAuth(db), (_req, res) => {
    res.json({ user: currentUser(res) });
  });

  // Deleting the account asks for the password again, so a session left open
  // on a shared computer is not enough to destroy someone's data.
  router.delete("/account", requireAuth(db), async (req, res) => {
    const user = currentUser(res);
    const body = loginBody.pick({ password: true }).parse(req.body);
    const found = await findUserWithHashByEmail(db, user.email);
    if (!found || !(await verifyPassword(body.password, found.password_hash))) {
      throw new HttpError(403, "Wrong password");
    }
    await deleteUser(db, user.id);
    await endSession(db, config, req, res);
    res.json({ ok: true });
  });

  return router;
}
