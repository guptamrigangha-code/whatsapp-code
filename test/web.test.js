import test from "node:test";
import assert from "node:assert/strict";
import { OWNER, makeBridge } from "./helpers.js";
import { WebServer } from "../src/web.js";

async function startWeb() {
  const { bridge, state, oc, wa } = makeBridge();
  const web = new WebServer({
    config: { ownerNumber: OWNER, webPort: 0, opencodeDir: oc.directory },
    state,
    oc,
    wa,
    bridge,
  });
  await web.listen(0);
  const port = web.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  return { web, base, bridge, state, oc, wa };
}

test("web ui serves the dashboard html", async (t) => {
  const { web, base } = await startWeb();
  t.after(() => web.close());
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/html/);
  const html = await r.text();
  assert.match(html, /WhatsApp → OpenCode bridge/);
});

test("web ui binds to 127.0.0.1 only", async (t) => {
  const { web } = await startWeb();
  t.after(() => web.close());
  const addr = web.server.address();
  assert.equal(addr.address, "127.0.0.1");
});

test("/api/status shows QR before login and connected after", async (t) => {
  const { web, base, wa } = await startWeb();
  t.after(() => web.close());

  const before = await (await fetch(`${base}/api/status`)).json();
  assert.equal(before.wa.state, "qr");
  assert.ok(before.wa.qr, "QR shown while unlinked");
  assert.equal(before.ownerNumber, OWNER);
  assert.deepEqual(before.ownerAllowList, [OWNER]);

  await wa.login();
  const after = await (await fetch(`${base}/api/status`)).json();
  assert.equal(after.wa.state, "connected");
  assert.equal(after.wa.qr, null);
  assert.equal(after.binding, null);
});

test("/api/sessions lists sessions, /api/bind and /api/unbind manage the binding", async (t) => {
  const { web, base, oc, state } = await startWeb();
  t.after(() => web.close());
  const jid = `${OWNER}@s.whatsapp.net`;

  const session = await oc.createSession({ title: "web session" });
  const list = await (await fetch(`${base}/api/sessions`)).json();
  assert.ok(list.sessions.some((s) => s.id === session.id));

  const bindR = await fetch(`${base}/api/bind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: session.id }),
  });
  assert.equal(bindR.status, 200);
  assert.equal(state.getBinding(jid).sessionId, session.id);

  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.binding.sessionId, session.id);
  assert.match(status.binding.model, /ibm\/claude-sonnet-5-5/);

  const unbindR = await fetch(`${base}/api/unbind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(unbindR.status, 200);
  assert.equal(state.getBinding(jid), null);
});

test("/api/bind with unknown session replies 404", async (t) => {
  const { web, base } = await startWeb();
  t.after(() => web.close());
  const r = await fetch(`${base}/api/bind`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: "ses_missing" }),
  });
  assert.equal(r.status, 404);
});

test("/api/models lists models and /api/model sets one for the bound session", async (t) => {
  const { web, base, bridge, oc } = await startWeb();
  t.after(() => web.close());
  const jid = `${OWNER}@s.whatsapp.net`;

  const models = await (await fetch(`${base}/api/models`)).json();
  assert.ok(models.models.length >= 2);

  await bridge.handleInbound({ jid, sender: jid, fromMe: false, text: "/new webmodel" });
  const setR = await fetch(`${base}/api/model`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerID: "opencode", modelID: "grok-4" }),
  });
  assert.equal(setR.status, 200);
  assert.equal(oc.calls.filter((c) => c.name === "setModel").length, 1);

  const status = await (await fetch(`${base}/api/status`)).json();
  assert.equal(status.binding.model, "opencode/grok-4");
});

test("/api/stop interrupts the bound session, errors without one", async (t) => {
  const { web, base, bridge, oc } = await startWeb();
  t.after(() => web.close());
  const jid = `${OWNER}@s.whatsapp.net`;

  const noBind = await fetch(`${base}/api/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(noBind.status, 400);

  await bridge.handleInbound({ jid, sender: jid, fromMe: false, text: "/new stopme" });
  const stopR = await fetch(`${base}/api/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(stopR.status, 200);
  assert.equal(oc.calls.filter((c) => c.name === "interrupt").length, 1);
});

test("/api/log returns the last messages, capped at 200", async (t) => {
  const { web, base, bridge, state } = await startWeb();
  t.after(() => web.close());
  const jid = `${OWNER}@s.whatsapp.net`;

  await bridge.handleInbound({ jid, sender: jid, fromMe: false, text: "/help" });
  const { log } = await (await fetch(`${base}/api/log`)).json();
  assert.ok(log.length >= 2);
  assert.equal(log[log.length - 2].dir, "in");
  assert.equal(log[log.length - 1].dir, "out");

  for (let i = 0; i < 210; i++) state.appendLog({ chat: jid, dir: "in", text: `m${i}` });
  const { log: capped } = await (await fetch(`${base}/api/log`)).json();
  assert.equal(capped.length, 200);
});

test("unknown routes reply 404", async (t) => {
  const { web, base } = await startWeb();
  t.after(() => web.close());
  const r = await fetch(`${base}/api/nope`);
  assert.equal(r.status, 404);
});
