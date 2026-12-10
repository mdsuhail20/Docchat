import type { Db } from "./pool.js";

export interface User {
  id: string;
  email: string;
}

interface UserWithHash extends User {
  password_hash: string;
}

/** Returns the new user, or null when the email is already registered. */
export async function createUser(
  db: Db,
  email: string,
  passwordHash: string,
): Promise<User | null> {
  const result = await db.query<User>(
    `insert into users (email, password_hash)
     values ($1, $2)
     on conflict (lower(email)) do nothing
     returning id, email`,
    [email, passwordHash],
  );
  return result.rows[0] ?? null;
}

export async function findUserWithHashByEmail(
  db: Db,
  email: string,
): Promise<UserWithHash | null> {
  const result = await db.query<UserWithHash>(
    "select id, email, password_hash from users where lower(email) = lower($1)",
    [email],
  );
  return result.rows[0] ?? null;
}

/**
 * Deletes the account. Every table that holds user data references users with
 * "on delete cascade", so sessions, documents, stored files, passages,
 * embeddings, conversations, answers, and quotes all go in this one statement.
 */
export async function deleteUser(db: Db, userId: string): Promise<void> {
  await db.query("delete from users where id = $1", [userId]);
}
