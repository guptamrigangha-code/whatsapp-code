import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { POST as createGroup } from "../app/api/groups/route.ts";
import { POST as postMessage, GET as getMessages } from "../app/api/groups/[id]/messages/route.ts";
import { POST as createKey } from "../app/api/keys/route.ts";
import { GET as claim } from "../app/api/runner/claim/route.ts";
import { POST as reply } from "../app/api/runner/reply/route.ts";
import { getDb } from "../lib/db.ts";
import { eq } from "drizzle-orm";
import { messages } from "../lib/schema.ts";
import { body, createApiKey, get, post, req, routeParams, uniqueEmail } from "./helpers.ts";

async function setup() {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const apiKey = await createApiKey(createKey, accessToken);
  const { group } = await body(await createGroup(post("/api/groups", { name: "runner-test", mode: "agent" }, accessToken)));
  return { accessToken, apiKey, group };
}

async function sendMessage(accessToken: string, groupId: string, content: string) {
  const res = await postMessage(
    post(`/api/groups/${groupId}/messages`, { content }, accessToken),
    routeParams({ id: groupId }),
  );
  assert.equal(res.status, 201);
  return (await body(res)).message;
}

test("claim returns the oldest pending message and marks it claimed", async () => {
  const { accessToken, apiKey, group } = await setup();
  await sendMessage(accessToken, group.id, "first");
  await sendMessage(accessToken, group.id, "second");

  const res = await claim(get("/api/runner/claim", apiKey));
  assert.equal(res.status, 200);
  const data = await body(res);
  assert.equal(data.message.content, "first");
  assert.equal(data.group.id, group.id);
  assert.equal(data.group.mode, "agent");

  // while "first" is in flight, the next message in the same group waits
  const again = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(again.message, null);
});

test("per-group queue: same group waits, other groups proceed", async () => {
  const { accessToken, apiKey, group } = await setup();
  const other = (await body(await createGroup(post("/api/groups", { name: "other", mode: "llm" }, accessToken)))).group;
  await sendMessage(accessToken, group.id, "one");
  await sendMessage(accessToken, group.id, "two");
  await sendMessage(accessToken, other.id, "other one");

  const first = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(first.message.content, "one");

  // same group is blocked while "one" is in flight
  const blocked = await body(await claim(get(`/api/runner/claim?group=${group.id}`, apiKey)));
  assert.equal(blocked.message, null);

  // a different group still proceeds
  const next = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(next.message.content, "other one");

  // both groups busy now
  const none = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(none.message, null);

  // answering "one" releases that group's queue
  assert.equal((await reply(post("/api/runner/reply", { messageId: first.message.id, content: "a" }, apiKey))).status, 201);
  const resumed = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(resumed.message.content, "two");
});

test("claim returns null when nothing is pending", async () => {
  const { apiKey } = await setup();
  const data = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(data.message, null);
});

test("claim filters by group", async () => {
  const { accessToken, apiKey, group } = await setup();
  const other = (await body(await createGroup(post("/api/groups", { name: "other", mode: "llm" }, accessToken)))).group;
  await sendMessage(accessToken, other.id, "in other group");

  const data = await body(await claim(get(`/api/runner/claim?group=${group.id}`, apiKey)));
  assert.equal(data.message, null);

  const data2 = await body(await claim(get(`/api/runner/claim?group=${other.id}`, apiKey)));
  assert.equal(data2.message.content, "in other group");
});

test("reply posts the assistant message and answers the user message", async () => {
  const { accessToken, apiKey, group } = await setup();
  const message = await sendMessage(accessToken, group.id, "question");

  const claimed = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(claimed.message.id, message.id);

  const res = await reply(post("/api/runner/reply", { messageId: message.id, content: "the answer" }, apiKey));
  assert.equal(res.status, 201);
  const data = await body(res);
  assert.equal(data.message.role, "assistant");
  assert.equal(data.message.replyToId, message.id);

  const list = await body(
    await getMessages(get(`/api/groups/${group.id}/messages`, accessToken), routeParams({ id: group.id })),
  );
  assert.equal(list.messages.length, 2);
  assert.equal(list.messages[1].content, "the answer");

  // answered message is never claimed again
  const reclaimed = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(reclaimed.message, null);
});

test("reply rejects already-answered messages with 409", async () => {
  const { accessToken, apiKey, group } = await setup();
  const message = await sendMessage(accessToken, group.id, "q");
  await claim(get("/api/runner/claim", apiKey));
  assert.equal(
    (await reply(post("/api/runner/reply", { messageId: message.id, content: "a1" }, apiKey))).status,
    201,
  );
  assert.equal(
    (await reply(post("/api/runner/reply", { messageId: message.id, content: "a2" }, apiKey))).status,
    409,
  );
});

test("expired lease makes a claimed message claimable again", async () => {
  const { accessToken, apiKey, group } = await setup();
  const message = await sendMessage(accessToken, group.id, "stuck");

  const first = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(first.message.id, message.id);

  // nothing to claim while the lease is fresh
  const none = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(none.message, null);

  // force the lease into the past
  await (await getDb()).update(messages).set({ leaseUntil: Date.now() - 1000 }).where(eq(messages.id, message.id));

  const second = await body(await claim(get("/api/runner/claim", apiKey)));
  assert.equal(second.message.id, message.id);

  // the late first runner can no longer double-answer
  assert.equal(
    (await reply(post("/api/runner/reply", { messageId: message.id, content: "late" }, apiKey))).status,
    201,
  );
  assert.equal(
    (await reply(post("/api/runner/reply", { messageId: message.id, content: "late2" }, apiKey))).status,
    409,
  );
});

test("runner endpoints reject JWT sessions and require api keys", async () => {
  const { accessToken } = await setup();
  assert.equal((await claim(get("/api/runner/claim", accessToken))).status, 401);
  assert.equal((await reply(post("/api/runner/reply", { messageId: "x", content: "y" }, accessToken))).status, 401);
  assert.equal((await claim(req("/api/runner/claim"))).status, 401);
});

test("runner cannot claim or reply across users", async () => {
  const { accessToken, group } = await setup();
  const message = await sendMessage(accessToken, group.id, "mine");

  const otherReg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const otherToken = (await body(otherReg)).accessToken;
  const otherKey = await createApiKey(createKey, otherToken);

  const claimed = await body(await claim(get("/api/runner/claim", otherKey)));
  assert.equal(claimed.message, null);

  assert.equal(
    (await reply(post("/api/runner/reply", { messageId: message.id, content: "intruder" }, otherKey))).status,
    404,
  );
});

test("reply validates its payload", async () => {
  const { apiKey } = await setup();
  assert.equal((await reply(post("/api/runner/reply", { content: "x" }, apiKey))).status, 400);
  assert.equal((await reply(post("/api/runner/reply", { messageId: "nope", content: "x" }, apiKey))).status, 404);
});
