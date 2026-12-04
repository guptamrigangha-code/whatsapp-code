import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { POST as login } from "../app/api/auth/login/route.ts";
import { POST as verify } from "../app/api/auth/verify/route.ts";
import { POST as resend } from "../app/api/auth/verify/resend/route.ts";
import { getDb } from "../lib/db.ts";
import { users, otpCodes } from "../lib/schema.ts";
import { eq } from "drizzle-orm";
import { sha256 } from "../lib/auth.ts";
import { body, get, post, routeParams, uniqueEmail } from "./helpers.ts";

// no SMTP configured in tests: registration auto-verifies (dev behavior)
test("without SMTP, registration verifies immediately", async () => {
  const res = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  assert.equal(res.status, 201);
  const data = await body(res);
  assert.equal(data.needsVerification, undefined);
  assert.equal(typeof data.accessToken, "string");
});

// OTP flow, exercised by planting a code directly (mail is not sent in tests)
async function unverifiedUserWithCode(code: string) {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  const db = await getDb();
  const user = (await db.select().from(users).where(eq(users.email, email)))[0];
  await db.update(users).set({ verifiedAt: null }).where(eq(users.id, user.id));
  await db.insert(otpCodes).values({
    userId: user.id,
    codeHash: sha256(code),
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  return { email, userId: user.id };
}

test("correct code verifies the account and issues tokens", async () => {
  const { email } = await unverifiedUserWithCode("123456");
  const res = await verify(post("/api/auth/verify", { email, code: "123456" }));
  assert.equal(res.status, 200);
  const data = await body(res);
  assert.equal(typeof data.accessToken, "string");
  assert.ok((res.headers.get("set-cookie") ?? "").includes("wb_refresh"));

  // login now works without another code
  const loginRes = await login(post("/api/auth/login", { email, password: "password123" }));
  assert.equal(loginRes.status, 200);
  assert.equal((await body(loginRes)).needsVerification, undefined);
});

test("wrong code is rejected and burns an attempt", async () => {
  const { email, userId } = await unverifiedUserWithCode("654321");
  assert.equal((await verify(post("/api/auth/verify", { email, code: "000000" }))).status, 401);

  const db = await getDb();
  const row = (await db.select().from(otpCodes).where(eq(otpCodes.userId, userId)))[0];
  assert.equal(row.attempts, 1);

  // the right code still works afterwards
  assert.equal((await verify(post("/api/auth/verify", { email, code: "654321" }))).status, 200);
});

test("expired code is rejected", async () => {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  const db = await getDb();
  const user = (await db.select().from(users).where(eq(users.email, email)))[0];
  await db.update(users).set({ verifiedAt: null }).where(eq(users.id, user.id));
  await db.insert(otpCodes).values({
    userId: user.id,
    codeHash: sha256("111222"),
    expiresAt: Date.now() - 1000,
  });
  assert.equal((await verify(post("/api/auth/verify", { email, code: "111222" }))).status, 401);
});

test("verify validates its payload and unknown accounts", async () => {
  assert.equal((await verify(post("/api/auth/verify", { email: "x@y.zz", code: "12" }))).status, 400);
  assert.equal((await verify(post("/api/auth/verify", { email: "nobody@nowhere.zz", code: "123456" }))).status, 404);
});

test("resend is a no-op for verified accounts and unknown users 404", async () => {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  const res = await resend(post("/api/auth/verify/resend", { email }));
  assert.equal(res.status, 200);
  assert.equal((await body(res)).alreadyVerified, true);
  assert.equal((await resend(post("/api/auth/verify/resend", { email: "nobody@nowhere.zz" }))).status, 404);
});
