import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as register } from "../app/api/auth/register/route.ts";
import { POST as createGroup, GET as listGroups } from "../app/api/groups/route.ts";
import { GET as claim } from "../app/api/runner/claim/route.ts";
import { POST as createKey } from "../app/api/keys/route.ts";
import { GET as getMessages, POST as postMessage } from "../app/api/groups/[id]/messages/route.ts";
import { GET as events } from "../app/api/groups/[id]/events/route.ts";
import { body, get, post, routeParams, uniqueEmail } from "./helpers.ts";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

test("events stream requires auth and membership", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const { group } = await body(await createGroup(post("/api/groups", { name: "sse", mode: "agent" }, accessToken)));

  assert.equal(
    (await events(get(`/api/groups/${group.id}/events`), routeParams({ id: group.id }))).status,
    401,
  );
  const outsider = await body(await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" })));
  assert.equal(
    (await events(get(`/api/groups/${group.id}/events`, outsider.accessToken), routeParams({ id: group.id }))).status,
    404,
  );
});

test("events stream delivers posted messages", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const { group } = await body(await createGroup(post("/api/groups", { name: "sse-live", mode: "agent" }, accessToken)));

  const res = await events(get(`/api/groups/${group.id}/events`, accessToken), routeParams({ id: group.id }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  const reader = res.body!.getReader();

  // first frame: the ready event
  const first = await withTimeout(reader.read(), 5000);
  assert.ok(!first.done);
  assert.match(new TextDecoder().decode(first.value), /event: ready/);

  // a message posted after subscribing arrives on the stream
  await postMessage(
    post(`/api/groups/${group.id}/messages`, { content: "hello sse" }, accessToken),
    routeParams({ id: group.id }),
  );

  let buf = "";
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const chunk = await withTimeout(reader.read(), deadline - Date.now());
    if (chunk.done) break;
    buf += new TextDecoder().decode(chunk.value);
    if (buf.includes("hello sse")) break;
  }
  assert.match(buf, /event: message/);
  assert.match(buf, /hello sse/);

  await reader.cancel();

  // and the catch-up list still works
  const list = await body(
    await getMessages(get(`/api/groups/${group.id}/messages`, accessToken), routeParams({ id: group.id })),
  );
  assert.equal(list.messages.at(-1).content, "hello sse");
});

test("runner presence flips the groups flag", async () => {
  const reg = await register(post("/api/auth/register", { email: uniqueEmail(), password: "password123" }));
  const { accessToken } = await body(reg);
  const { group } = await body(await createGroup(post("/api/groups", { name: "runner-status", mode: "agent" }, accessToken)));

  const keyRes = await body(await createKey(post("/api/keys", { name: "runner-status" }, accessToken)));
  const apiKey = keyRes.apiKey;

  // before any claim: no runner
  const before = await body(await listGroups(get("/api/groups", accessToken)));
  assert.equal(before.runnerConnected, false);

  // a claim poll marks the runner present
  await claim(get("/api/runner/claim", apiKey));

  const after = await body(await listGroups(get("/api/groups", accessToken)));
  assert.equal(after.runnerConnected, true);
});
