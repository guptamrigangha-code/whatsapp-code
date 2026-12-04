import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { GET as listKeys, POST as createKey } from "../app/api/keys/route.ts";
import { DELETE as deleteKey } from "../app/api/keys/[id]/route.ts";
import { GET as listGroups } from "../app/api/groups/route.ts";
import { body, createApiKey, del, get, post, routeParams, uniqueEmail } from "./helpers.ts";

test("api key creation returns the full key exactly once", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);

  const res = await createKey(post("/api/keys", { name: "runner" }, accessToken));
  assert.equal(res.status, 201);
  const data = await body(res);
  assert.match(data.apiKey, /^wbk_[0-9a-f]{48}$/);
  assert.equal(data.key.name, "runner");
  assert.ok(data.key.prefix.startsWith("wbk_"));
});

test("key list shows only the prefix, never the full key", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const created = await body(await createKey(post("/api/keys", {}, accessToken)));

  const res = await listKeys(get("/api/keys", accessToken));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes(created.apiKey), "full key must not appear in list");
  const data = JSON.parse(text);
  assert.equal(data.keys.length, 1);
  assert.ok(data.keys[0].prefix.startsWith("wbk_"));
});

test("api key authenticates Bearer calls", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const apiKey = await createApiKey(createKey, accessToken);

  const res = await listGroups(get("/api/groups", apiKey));
  assert.equal(res.status, 200);
});

test("wrong or malformed api key is 401", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  await createApiKey(createKey, accessToken);

  assert.equal((await listGroups(get("/api/groups", "wbk_deadbeef"))).status, 401);
  assert.equal((await listGroups(get("/api/groups", "wbk_"))).status, 401);
});

test("revoked api key no longer authenticates", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const apiKey = await createApiKey(createKey, accessToken);
  assert.equal((await listGroups(get("/api/groups", apiKey))).status, 200);

  const listed = await body(await listKeys(get("/api/keys", accessToken)));
  const revoke = await deleteKey(
    del(`/api/keys/${listed.keys[0].id}`, accessToken),
    routeParams({ id: listed.keys[0].id }),
  );
  assert.equal(revoke.status, 200);

  assert.equal((await listGroups(get("/api/groups", apiKey))).status, 401);

  // deleted keys are gone from the list entirely
  const after = await body(await listKeys(get("/api/keys", accessToken)));
  assert.equal(after.keys.length, 0);
});

test("api keys cannot manage api keys (JWT only)", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const apiKey = await createApiKey(createKey, accessToken);

  assert.equal((await listKeys(get("/api/keys", apiKey))).status, 401);
  assert.equal((await createKey(post("/api/keys", {}, apiKey))).status, 401);
});

test("revoke only touches the owner's keys", async () => {
  const reg1 = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const reg2 = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken: token1 } = await body(reg1);
  const { accessToken: token2 } = await body(reg2);
  const apiKey1 = await createApiKey(createKey, token1);
  await createApiKey(createKey, token2);

  const listed2 = await body(await listKeys(get("/api/keys", token2)));
  const res = await deleteKey(
    del(`/api/keys/${listed2.keys[0].id}`, token2),
    routeParams({ id: listed2.keys[0].id }),
  );
  assert.equal(res.status, 200);

  // user 1's key untouched
  assert.equal((await listGroups(get("/api/groups", apiKey1))).status, 200);
});
