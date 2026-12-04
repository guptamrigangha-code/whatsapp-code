import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { POST as login } from "../app/api/auth/login/route.ts";
import { POST as refresh } from "../app/api/auth/refresh/route.ts";
import { POST as logout } from "../app/api/auth/logout/route.ts";
import { GET as listGroups } from "../app/api/groups/route.ts";
import { body, cookieValue, get, post, req, uniqueEmail } from "./helpers.ts";

test("register creates a user and returns tokens", async () => {
  const email = uniqueEmail();
  const res = await register(post("/api/auth/register", { email, password: "password123" }));
  assert.equal(res.status, 201);
  const data = await body(res);
  assert.equal(data.user.email, email);
  assert.equal(typeof data.accessToken, "string");
  assert.ok(cookieValue(res, "wb_refresh"), "refresh cookie set");
});

test("register rejects duplicate email with 409", async () => {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  const res = await register(post("/api/auth/register", { email, password: "password123" }));
  assert.equal(res.status, 409);
});

test("register validates input", async () => {
  assert.equal((await register(post("/api/auth/register", { email: "nope", password: "password123" }))).status, 400);
  assert.equal((await register(post("/api/auth/register", { email: uniqueEmail(), password: "short" }))).status, 400);
});

test("login rejects wrong credentials with 401", async () => {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  assert.equal((await login(post("/api/auth/login", { email, password: "wrongpass1" }))).status, 401);
  assert.equal((await login(post("/api/auth/login", { email: uniqueEmail(), password: "password123" }))).status, 401);
});

test("login returns a fresh access token and refresh cookie", async () => {
  const email = uniqueEmail();
  await register(post("/api/auth/register", { email, password: "password123" }));
  const res = await login(post("/api/auth/login", { email, password: "password123" }));
  assert.equal(res.status, 200);
  const data = await body(res);
  assert.equal(typeof data.accessToken, "string");
  assert.ok(cookieValue(res, "wb_refresh"));
});

test("access token authorizes API calls; missing token is 401", async () => {
  const email = uniqueEmail();
  const reg = await register(post("/api/auth/register", { email, password: "password123" }));
  const { accessToken } = await body(reg);

  assert.equal((await listGroups(get("/api/groups"))).status, 401);
  assert.equal((await listGroups(get("/api/groups", "not-a-token"))).status, 401);
  assert.equal((await listGroups(get("/api/groups", accessToken))).status, 200);
});

test("refresh rotates the token: old cookie stops working", async () => {
  const email = uniqueEmail();
  const reg = await register(post("/api/auth/register", { email, password: "password123" }));
  const cookie = cookieValue(reg, "wb_refresh")!;

  const first = await refresh(
    req("/api/auth/refresh", { method: "POST", headers: { cookie: `wb_refresh=${cookie}` } }),
  );
  assert.equal(first.status, 200);
  const data = await body(first);
  assert.equal(typeof data.accessToken, "string");
  const newCookie = cookieValue(first, "wb_refresh")!;
  assert.notEqual(newCookie, cookie);

  // replaying the old (consumed) refresh token must fail
  const replay = await refresh(
    req("/api/auth/refresh", { method: "POST", headers: { cookie: `wb_refresh=${cookie}` } }),
  );
  assert.equal(replay.status, 401);

  // the new cookie works
  const again = await refresh(
    req("/api/auth/refresh", { method: "POST", headers: { cookie: `wb_refresh=${newCookie}` } }),
  );
  assert.equal(again.status, 200);
});

test("refresh without a cookie is 401", async () => {
  const res = await refresh(req("/api/auth/refresh", { method: "POST" }));
  assert.equal(res.status, 401);
});

test("logout invalidates the refresh token", async () => {
  const email = uniqueEmail();
  const reg = await register(post("/api/auth/register", { email, password: "password123" }));
  const cookie = cookieValue(reg, "wb_refresh")!;

  const out = await logout(
    req("/api/auth/logout", { method: "POST", headers: { cookie: `wb_refresh=${cookie}` } }),
  );
  assert.equal(out.status, 200);

  const after = await refresh(
    req("/api/auth/refresh", { method: "POST", headers: { cookie: `wb_refresh=${cookie}` } }),
  );
  assert.equal(after.status, 401);
});

test("login is rate limited per IP", async () => {
  process.env.LOGIN_RATE_LIMIT = "3";
  try {
    let last;
    for (let i = 0; i < 4; i++) {
      last = await login(post("/api/auth/login", { email: "nobody@example.com", password: "wrong" }));
    }
    assert.equal(last.status, 429);
    assert.match((await body(last)).error, /too many/);
  } finally {
    process.env.LOGIN_RATE_LIMIT = undefined;
  }
});

test("registration can be disabled and is rate limited", async () => {
  process.env.REGISTRATION_OPEN = "false";
  try {
    const res = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
    assert.equal(res.status, 403);
    assert.match((await body(res)).error, /disabled/);
  } finally {
    process.env.REGISTRATION_OPEN = undefined;
  }

  process.env.REGISTER_RATE_LIMIT = "2";
  try {
    let last;
    for (let i = 0; i < 3; i++) {
      last = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
    }
    assert.equal(last.status, 429);
  } finally {
    process.env.REGISTER_RATE_LIMIT = undefined;
  }
});
