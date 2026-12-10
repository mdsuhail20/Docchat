import type { Db } from "./pool.js";
import type { User } from "./users.js";

export async function createSession(
  db: Db,
  userId: string,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  await db.query(
    "insert into sessions (user_id, token_hash, expires_at) values ($1, $2, $3)",
    [userId, tokenHash, expiresAt],
  );
}

/** Returns the user who owns an unexpired session, or null. */
export async function findUserBySessionTokenHash(
  db: Db,
  tokenHash: string,
): Promise<User | null> {
  const result = await db.query<User>(
    `select u.id, u.email
       from sessions s
       join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function deleteSession(db: Db, tokenHash: string): Promise<void> {
  await db.query("delete from sessions where token_hash = $1", [tokenHash]);
}

export async function deleteExpiredSessions(db: Db): Promise<void> {
  await db.query("delete from sessions where expires_at <= now()");
}
