import test from "node:test";
import assert from "node:assert/strict";
import { OWNER, STRANGER, makeBridge } from "./helpers.js";

test("non-owner message is dropped, never answered, never prompted", async () => {
  const { bridge, oc, wa } = makeBridge();
  const result = await bridge.handleInbound({
    jid: `${STRANGER}@s.whatsapp.net`,
    sender: `${STRANGER}@s.whatsapp.net`,
    fromMe: false,
    text: "let me in",
  });
  assert.equal(result, "dropped");
  assert.equal(wa.sent.length, 0);
  assert.equal(oc.calls.filter((c) => c.name === "prompt").length, 0);
});

test("group message is dropped even from the owner", async () => {
  const { bridge, wa } = makeBridge();
  const result = await bridge.handleInbound({
    jid: "12036302@g.us",
    sender: `${OWNER}@s.whatsapp.net`,
    fromMe: false,
    text: "hi group",
  });
  assert.equal(result, "dropped");
  assert.equal(wa.sent.length, 0);
});

test("owner message from own phone is accepted (message yourself)", async () => {
  const { bridge, wa } = makeBridge();
  const result = await bridge.handleInbound({
    jid: `${OWNER}@s.whatsapp.net`,
    sender: `${OWNER}@s.whatsapp.net`,
    fromMe: true,
    text: "hello myself",
  });
  assert.notEqual(result, "dropped");
  assert.ok(wa.sent.length > 0); // hint: no session bound yet
});

test("owner message is answered", async () => {
  const { bridge, wa } = makeBridge();
  const result = await bridge.handleInbound({
    jid: `${OWNER}@s.whatsapp.net`,
    sender: `${OWNER}@s.whatsapp.net`,
    fromMe: false,
    text: "hello",
  });
  assert.notEqual(result, "dropped");
  assert.ok(wa.sent.length > 0);
});

test("owner with a bound number-suffixed jid still matches", async () => {
  const { bridge } = makeBridge();
  const result = await bridge.handleInbound({
    jid: `${OWNER}:5@s.whatsapp.net`,
    sender: `${OWNER}@s.whatsapp.net`,
    fromMe: false,
    text: "hello",
  });
  assert.notEqual(result, "dropped");
});

test("fromMe message to a stranger chat is dropped", async () => {
  const { bridge, wa } = makeBridge();
  const result = await bridge.handleInbound({
    jid: `${STRANGER}@s.whatsapp.net`,
    sender: `${STRANGER}@s.whatsapp.net`,
    fromMe: true,
    text: "outgoing sync",
  });
  assert.equal(result, "dropped");
  assert.equal(wa.sent.length, 0);
});
