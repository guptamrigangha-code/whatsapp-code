import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as health } from "../app/api/health/route.ts";
import { POST as register } from "../app/api/auth/register/route.ts";
import { GET as listGroups, POST as createGroup } from "../app/api/groups/route.ts";
import { GET as getMessages, POST as postMessage } from "../app/api/groups/[id]/messages/route.ts";
import { POST as createKey } from "../app/api/keys/route.ts";
import { POST as setSession } from "../app/api/groups/[id]/session/route.ts";
import { GET as claim } from "../app/api/runner/claim/route.ts";
import { body, createApiKey, get, post, routeParams, uniqueEmail } from "./helpers.ts";

async function newUserWithToken() {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  return (await body(reg)).accessToken;
}

test("health endpoint responds ok", async () => {
  const res = await health();
  assert.equal(res.status, 200);
  assert.deepEqual(await body(res), { ok: true });
});

test("create group via JWT and via API key", async () => {
  const accessToken = await newUserWithToken();
  const apiKey = await createApiKey(createKey, accessToken);

  for (const token of [accessToken, apiKey]) {
    const res = await createGroup(post("/api/groups", { name: `g-${token.slice(0, 8)}`, mode: "llm" }, token));
    assert.equal(res.status, 201);
    const data = await body(res);
    assert.equal(data.group.mode, "llm");
    assert.ok(data.group.id);
  }
});

test("group creation validates name and mode", async () => {
  const accessToken = await newUserWithToken();
  assert.equal((await createGroup(post("/api/groups", { name: "", mode: "agent" }, accessToken))).status, 400);
  assert.equal((await createGroup(post("/api/groups", { name: "x", mode: "wat" }, accessToken))).status, 400);
});

test("groups list only shows own groups", async () => {
  const token1 = await newUserWithToken();
  const token2 = await newUserWithToken();
  const g1 = await body(await createGroup(post("/api/groups", { name: "mine", mode: "agent" }, token1)));

  const res1 = await listGroups(get("/api/groups", token1));
  assert.equal((await body(res1)).groups.length, 1);
  const res2 = await listGroups(get("/api/groups", token2));
  assert.equal((await body(res2)).groups.length, 0);
  void g1;
});

test("post and list messages in a group", async () => {
  const accessToken = await newUserWithToken();
  const { group } = await body(await createGroup(post("/api/groups", { name: "chat", mode: "agent" }, accessToken)));

  const sent = await postMessage(
    post(`/api/groups/${group.id}/messages`, { content: "hello there" }, accessToken),
    routeParams({ id: group.id }),
  );
  assert.equal(sent.status, 201);
  const sentData = await body(sent);
  assert.equal(sentData.message.role, "user");
  assert.equal(sentData.message.content, "hello there");

  const list = await getMessages(
    get(`/api/groups/${group.id}/messages`, accessToken),
    routeParams({ id: group.id }),
  );
  assert.equal(list.status, 200);
  const listData = await body(list);
  assert.equal(listData.messages.length, 1);
  assert.equal(listData.messages[0].content, "hello there");
  assert.equal(listData.group.name, "chat");
});

test("message validation", async () => {
  const accessToken = await newUserWithToken();
  const { group } = await body(await createGroup(post("/api/groups", { name: "v", mode: "agent" }, accessToken)));
  const params = routeParams({ id: group.id });
  assert.equal((await postMessage(post(`/api/groups/${group.id}/messages`, {}, accessToken), params)).status, 400);
  assert.equal(
    (await postMessage(post(`/api/groups/${group.id}/messages`, { content: "   " }, accessToken), params)).status,
    400,
  );
});

test("non-members cannot read or post group messages", async () => {
  const token1 = await newUserWithToken();
  const token2 = await newUserWithToken();
  const { group } = await body(await createGroup(post("/api/groups", { name: "private", mode: "agent" }, token1)));
  const params = routeParams({ id: group.id });

  assert.equal((await getMessages(get(`/api/groups/${group.id}/messages`, token2), params)).status, 404);
  assert.equal(
    (await postMessage(post(`/api/groups/${group.id}/messages`, { content: "hi" }, token2), params)).status,
    404,
  );
});

test("unknown group is 404", async () => {
  const accessToken = await newUserWithToken();
  const params = routeParams({ id: "does-not-exist" });
  assert.equal((await getMessages(get("/api/groups/does-not-exist/messages", accessToken), params)).status, 404);
});

test("group session binding is stored, listed and carried in claims", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const apiKey = await createApiKey(createKey, accessToken);
  const { group } = await body(await createGroup(post("/api/groups", { name: "bound", mode: "agent" }, accessToken)));

  // bind via api key
  const bound = await body(
    await setSession(post(`/api/groups/${group.id}/session`, { sessionId: "ses_test123" }, apiKey), routeParams({ id: group.id })),
  );
  assert.equal(bound.group.harnessSessionId, "ses_test123");

  // listed in GET /api/groups
  const listed = await body(await listGroups(get("/api/groups", accessToken)));
  assert.equal(listed.groups.find((g: { id: string }) => g.id === group.id).harnessSessionId, "ses_test123");

  // carried in the runner claim
  await postMessage(post(`/api/groups/${group.id}/messages`, { content: "hello" }, apiKey), routeParams({ id: group.id }));
  const claimed = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(claimed.group.sessionId, "ses_test123");

  // null clears it
  await setSession(post(`/api/groups/${group.id}/session`, { sessionId: null }, accessToken), routeParams({ id: group.id }));
  const cleared = await body(await listGroups(get("/api/groups", accessToken)));
  assert.equal(cleared.groups.find((g: { id: string }) => g.id === group.id).harnessSessionId, null);

  // non-members cannot bind
  const outsider = await body(await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" })));
  assert.equal(
    (await setSession(post(`/api/groups/${group.id}/session`, { sessionId: "ses_evil" }, outsider.accessToken), routeParams({ id: group.id }))).status,
    404,
  );
});
