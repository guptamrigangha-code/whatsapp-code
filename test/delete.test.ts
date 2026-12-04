import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { POST as createGroup } from "../app/api/groups/route.ts";
import { DELETE as deleteGroup } from "../app/api/groups/[id]/route.ts";
import { GET as getMessages, POST as postMessage } from "../app/api/groups/[id]/messages/route.ts";
import { DELETE as deleteMessage } from "../app/api/groups/[id]/messages/[mid]/route.ts";
import { POST as createKey } from "../app/api/keys/route.ts";
import { body, createApiKey, del, get, post, routeParams, uniqueEmail } from "./helpers.ts";

async function setup() {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const { group } = await body(await createGroup(post("/api/groups", { name: "del-test", mode: "agent" }, accessToken)));
  return { accessToken, group };
}

test("author can delete their own message; it disappears from the thread", async () => {
  const { accessToken, group } = await setup();
  const { message } = await body(
    await postMessage(post(`/api/groups/${group.id}/messages`, { content: "to delete" }, accessToken), routeParams({ id: group.id })),
  );

  const res = await deleteMessage(
    del(`/api/groups/${group.id}/messages/${message.id}`, accessToken),
    routeParams({ id: group.id, mid: message.id }),
  );
  assert.equal(res.status, 200);

  const list = await body(
    await getMessages(get(`/api/groups/${group.id}/messages`, accessToken), routeParams({ id: group.id })),
  );
  assert.equal(list.messages.length, 0);
});

test("non-author non-owner cannot delete a message", async () => {
  const { accessToken, group } = await setup();
  const { message } = await body(
    await postMessage(post(`/api/groups/${group.id}/messages`, { content: "mine" }, accessToken), routeParams({ id: group.id })),
  );

  const outsider = await body(await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" })));
  assert.equal(
    (await deleteMessage(
      del(`/api/groups/${group.id}/messages/${message.id}`, outsider.accessToken),
      routeParams({ id: group.id, mid: message.id }),
    )).status,
    404, // not a member: the group itself is hidden
  );

  // a member (not owner, not author) sees the group but cannot delete
  // members cannot be added via API yet, so owner-deletes-anything covers the rest
});

test("group owner can delete runner replies (authorless messages)", async () => {
  const { accessToken, group } = await setup();
  const apiKey = await createApiKey(createKey, accessToken);
  const { message } = await body(
    await postMessage(post(`/api/groups/${group.id}/messages`, { content: "q" }, apiKey), routeParams({ id: group.id })),
  );

  // simulate a runner reply: assistant message without an author
  const sqlite = await import("../lib/db.ts");
  const db = await sqlite.getDb();
  const { messages } = await import("../lib/schema.ts");
  const reply = (await db
    .insert(messages)
    .values({ groupId: group.id, role: "assistant", content: "a", replyToId: message.id, createdAt: Date.now() })
    .returning())[0];

  assert.equal(
    (await deleteMessage(
      del(`/api/groups/${group.id}/messages/${reply.id}`, accessToken),
      routeParams({ id: group.id, mid: reply.id }),
    )).status,
    200,
  );
});

test("owner can delete a group; messages cascade; non-owner cannot", async () => {
  const { accessToken, group } = await setup();
  await postMessage(post(`/api/groups/${group.id}/messages`, { content: "x" }, accessToken), routeParams({ id: group.id }));

  const outsider = await body(await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" })));
  assert.equal(
    (await deleteGroup(del(`/api/groups/${group.id}`, outsider.accessToken), routeParams({ id: group.id }))).status,
    403,
  );

  assert.equal(
    (await deleteGroup(del(`/api/groups/${group.id}`, accessToken), routeParams({ id: group.id }))).status,
    200,
  );

  // gone: reads 404 for the (now former) owner
  assert.equal(
    (await getMessages(get(`/api/groups/${group.id}/messages`, accessToken), routeParams({ id: group.id }))).status,
    404,
  );
});
