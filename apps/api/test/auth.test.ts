import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { Client, resetData, startTestApp, type TestApp } from "./helpers.js";

let app: TestApp;
const password = "correct horse battery";

before(async () => {
  app = await startTestApp();
});
beforeEach(async () => {
  await resetData(app.db);
});
after(async () => {
  await app.close();
});

test("sign-up starts a session and /me returns the user", async () => {
  const client = new Client(app.baseUrl);
  const signup = await client.post("/api/auth/signup", { email: "Ada@Example.com", password });
  assert.equal(signup.status, 201);
  assert.equal(signup.body.user.email, "ada@example.com");

  const cookie = signup.setCookie.join(";").toLowerCase();
  assert.match(cookie, /httponly/);
  assert.match(cookie, /samesite=lax/);

  const me = await client.get("/api/auth/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, "ada@example.com");
  assert.equal(me.body.user.password_hash, undefined);
});

test("/me without a session is 401", async () => {
  const me = await new Client(app.baseUrl).get("/api/auth/me");
  assert.equal(me.status, 401);
});

test("the same email cannot register twice, whatever the letter case", async () => {
  await new Client(app.baseUrl).post("/api/auth/signup", { email: "ada@example.com", password });
  const again = await new Client(app.baseUrl).post("/api/auth/signup", {
    email: "ADA@example.com",
    password,
  });
  assert.equal(again.status, 409);
});

test("bad input is rejected with a readable message", async () => {
  const client = new Client(app.baseUrl);
  const shortPassword = await client.post("/api/auth/signup", {
    email: "ada@example.com",
    password: "short",
  });
  assert.equal(shortPassword.status, 400);
  assert.match(shortPassword.body.error, /at least 10 characters/);

  const badEmail = await client.post("/api/auth/signup", { email: "not-an-email", password });
  assert.equal(badEmail.status, 400);

  const empty = await client.post("/api/auth/signup", {});
  assert.equal(empty.status, 400);
});

test("login works, and a wrong password looks the same as an unknown email", async () => {
  await new Client(app.baseUrl).post("/api/auth/signup", { email: "ada@example.com", password });

  const client = new Client(app.baseUrl);
  const ok = await client.post("/api/auth/login", { email: "ada@example.com", password });
  assert.equal(ok.status, 200);
  assert.equal((await client.get("/api/auth/me")).status, 200);

  const wrong = await new Client(app.baseUrl).post("/api/auth/login", {
    email: "ada@example.com",
    password: "not the password",
  });
  const unknown = await new Client(app.baseUrl).post("/api/auth/login", {
    email: "nobody@example.com",
    password,
  });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
});

test("logout ends the session on the server, so a copied cookie stops working", async () => {
  const client = new Client(app.baseUrl);
  await client.post("/api/auth/signup", { email: "ada@example.com", password });
  const stolen = client.cookie;

  assert.equal((await client.post("/api/auth/logout")).status, 200);
  assert.equal(client.cookie, "");

  const replay = new Client(app.baseUrl);
  replay.cookie = stolen;
  assert.equal((await replay.get("/api/auth/me")).status, 401);
});

test("each session only ever resolves to its own user", async () => {
  const ada = new Client(app.baseUrl);
  const bob = new Client(app.baseUrl);
  await ada.post("/api/auth/signup", { email: "ada@example.com", password });
  await bob.post("/api/auth/signup", { email: "bob@example.com", password });

  assert.equal((await ada.get("/api/auth/me")).body.user.email, "ada@example.com");
  assert.equal((await bob.get("/api/auth/me")).body.user.email, "bob@example.com");
});

test("the raw session token is not stored in the database", async () => {
  const client = new Client(app.baseUrl);
  await client.post("/api/auth/signup", { email: "ada@example.com", password });
  const token = client.cookie.split("=")[1];
  const rows = await app.db.query<{ token_hash: string }>("select token_hash from sessions");
  assert.equal(rows.rowCount, 1);
  assert.notEqual(rows.rows[0]?.token_hash, token);
});

test("a state-changing request from another site's origin is refused", async () => {
  const client = new Client(app.baseUrl);
  const res = await client.post(
    "/api/auth/signup",
    { email: "ada@example.com", password },
    { origin: "https://evil.example" },
  );
  assert.equal(res.status, 403);

  const sameSite = await client.post(
    "/api/auth/signup",
    { email: "ada@example.com", password },
    { origin: app.config.WEB_ORIGIN },
  );
  assert.equal(sameSite.status, 201);
});
