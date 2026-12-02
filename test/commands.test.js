import test from "node:test";
import assert from "node:assert/strict";
import { OWNER, makeBridge, sleep } from "./helpers.js";

const jid = `${OWNER}@s.whatsapp.net`;

function msg(text) {
  return { jid, sender: jid, fromMe: false, text };
}

async function send(bridge, text) {
  return bridge.handleInbound(msg(text));
}

test("/help lists the commands", async () => {
  const { bridge, wa } = makeBridge();
  await send(bridge, "/help");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /\/sessions/);
  assert.match(text, /\/bind/);
  assert.match(text, /\/stop/);
});

test("/new creates and binds a session", async () => {
  const { bridge, state, oc } = makeBridge();
  await send(bridge, "/new my project");
  assert.equal(oc.calls.filter((c) => c.name === "createSession").length, 1);
  const binding = state.getBinding(jid);
  assert.ok(binding);
  assert.equal(binding.sessionId, "ses_fake_1");
});

test("/sessions lists sessions with numbers and marks the bound one", async () => {
  const { bridge, oc, wa } = makeBridge();
  await oc.createSession({ title: "first" });
  await oc.createSession({ title: "second" });
  await send(bridge, "/sessions");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /1\. second/);
  assert.match(text, /2\. first/);
});

test("/bind by number binds the listed session", async () => {
  const { bridge, state, oc } = makeBridge();
  await oc.createSession({ title: "alpha" });
  await oc.createSession({ title: "beta" });
  await send(bridge, "/bind 1");
  assert.equal(state.getBinding(jid).sessionId, "ses_fake_2");
});

test("/bind by session id binds it, bad id replies error", async () => {
  const { bridge, state, wa } = makeBridge();
  const { oc } = bridge;
  const session = await oc.createSession({ title: "gamma" });
  await send(bridge, `/bind ${session.id}`);
  assert.equal(state.getBinding(jid).sessionId, session.id);

  wa.sent.length = 0;
  await send(bridge, "/bind ses_does_not_exist");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /not found/i);
});

test("/bind without a session list or valid number replies an error", async () => {
  const { bridge, wa } = makeBridge();
  await send(bridge, "/bind 99");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /No session number 99/);
});

test("/model shows, sets and rejects bad args", async () => {
  const { bridge, oc, wa } = makeBridge();
  await send(bridge, "/new t");
  wa.sent.length = 0;

  await send(bridge, "/model");
  assert.match(wa.sent.map((s) => s.text).join(""), /ibm\/claude-sonnet-5-5/);

  await send(bridge, "/model opencode/grok-4");
  assert.equal(oc.calls.filter((c) => c.name === "setModel").length, 1);
  wa.sent.length = 0;
  await send(bridge, "/model");
  assert.match(wa.sent.map((s) => s.text).join(""), /opencode\/grok-4/);

  wa.sent.length = 0;
  await send(bridge, "/model nonsense");
  assert.match(wa.sent.map((s) => s.text).join(""), /Usage: \/model/);
});

test("/models lists available models", async () => {
  const { bridge, wa } = makeBridge();
  await send(bridge, "/models");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /ibm\/claude-sonnet-5-5/);
  assert.match(text, /opencode\/grok-4/);
});

test("/unbind removes the binding", async () => {
  const { bridge, state, wa } = makeBridge();
  await send(bridge, "/new t");
  await send(bridge, "/unbind");
  assert.equal(state.getBinding(jid), null);
  assert.match(wa.sent.map((s) => s.text).join("\n"), /removed/i);
});

test("/stop interrupts the bound session", async () => {
  const { bridge, oc } = makeBridge();
  await send(bridge, "/new t");
  await send(bridge, "/stop");
  assert.equal(oc.calls.filter((c) => c.name === "interrupt").length, 1);
});

test("/status reports connection and binding", async () => {
  const { bridge, wa } = makeBridge();
  await wa.login();
  await send(bridge, "/new the title");
  wa.sent.length = 0;
  await send(bridge, "/status");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /WhatsApp: connected/);
  assert.match(text, /the title/);
});

test("plain message goes to the bound session and the answer comes back", async () => {
  const { bridge, oc, wa, state } = makeBridge();
  await send(bridge, "/new work");
  wa.sent.length = 0;

  const pending = send(bridge, "what is 2+2?");
  await sleep(20);
  oc.finishExecution(state.getBinding(jid).sessionId, "4");
  assert.equal(await pending, "sent");
  assert.equal(oc.calls.filter((c) => c.name === "prompt").length, 1);
  const reply = wa.sent.map((s) => s.text).join("");
  assert.equal(reply, "4");
  // typing indicator was sent while working
  assert.ok(wa.typing.length >= 1);
});

test("plain message without a binding gets a hint, not an error", async () => {
  const { bridge, wa, oc } = makeBridge();
  await send(bridge, "hello");
  const text = wa.sent.map((s) => s.text).join("\n");
  assert.match(text, /No OpenCode session bound/);
  assert.equal(oc.calls.filter((c) => c.name === "prompt").length, 0);
});

test("unknown command replies with help hint", async () => {
  const { bridge, wa } = makeBridge();
  await send(bridge, "/frobnicate");
  assert.match(wa.sent.map((s) => s.text).join("\n"), /Unknown command/);
});

test("permission question reaches the chat; yes allows once, no denies", async () => {
  const { bridge, oc, wa, state } = makeBridge();
  await send(bridge, "/new perm test");
  const sessionId = state.getBinding(jid).sessionId;

  const pending = send(bridge, "delete the database");
  await sleep(20);
  oc.askPermission(sessionId, {
    id: "per_1",
    action: "bash",
    resources: ["rm -rf /tmp/x"],
    message: "Allow rm -rf /tmp/x?",
  });
  await sleep(20);
  const question = wa.sent.map((s) => s.text).join("\n");
  assert.match(question, /permission request/i);
  assert.match(question, /rm -rf \/tmp\/x/);

  wa.sent.length = 0;
  await send(bridge, "no");
  const denied = oc.calls.find((c) => c.name === "replyPermission");
  assert.ok(denied, "replyPermission called");
  assert.equal(denied.args[2], "reject");
  assert.match(wa.sent.map((s) => s.text).join(" "), /Denied/i);

  oc.finishExecution(sessionId, "okay, not deleting");
  assert.equal(await pending, "sent");
});

test("yes answers a permission request with once", async () => {
  const { bridge, oc, state } = makeBridge();
  await send(bridge, "/new t2");
  const sessionId = state.getBinding(jid).sessionId;

  const pending = send(bridge, "do it");
  await sleep(20);
  oc.askPermission(sessionId, { id: "per_2", action: "bash", resources: ["ls"] });
  await sleep(20);
  await send(bridge, "yes");
  const allowed = oc.calls.find((c) => c.name === "replyPermission");
  assert.equal(allowed.args[2], "once");
  oc.finishExecution(sessionId, "done");
  assert.equal(await pending, "sent");
});

test("permission times out as no", async () => {
  const { bridge, oc } = makeBridge({ config: undefined });
  const { state } = bridge;
  await bridge.handleInbound(msg("/new t3"));
  const sessionId = state.getBinding(jid).sessionId;
  const pending = bridge.handleInbound(msg("run it"));
  await sleep(20);
  oc.askPermission(sessionId, { id: "per_3", action: "bash", resources: ["ls"] });
  await sleep(20);
  // force the timeout path
  const entry = bridge.pendingPermissions.get(sessionId);
  assert.ok(entry, "pending permission exists");
  await bridge.resolvePermission(sessionId, "reject", "timed out");
  const denied = oc.calls.find((c) => c.name === "replyPermission");
  assert.equal(denied.args[2], "reject");
  oc.finishExecution(sessionId, "not run");
  assert.equal(await pending, "sent");
});

test("long answers are chunked at about 3500 characters", async () => {
  const { bridge, oc, wa, state } = makeBridge();
  await send(bridge, "/new long");
  const sessionId = state.getBinding(jid).sessionId;
  const pending = send(bridge, "write a lot");
  await sleep(20);
  oc.finishExecution(sessionId, "x".repeat(10000));
  await pending;
  assert.ok(wa.sent.length >= 3, "expected multiple chunks");
  for (const s of wa.sent) assert.ok(s.text.length <= 3500);
});
