import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { State } from "../src/state.js";

function tmpStateFile() {
  return join(mkdtempSync(join(tmpdir(), "wa-state-")), "state.json");
}

test("empty state starts clean", () => {
  const state = new State({ file: tmpStateFile() }).load();
  assert.equal(state.getBinding("x"), null);
  assert.deepEqual(state.log, []);
});

test("binding survives a restart (new instance, same file)", () => {
  const file = tmpStateFile();
  const a = new State({ file }).load();
  a.setBinding("chat1", { sessionId: "ses_1", title: "work" });
  const b = new State({ file }).load();
  assert.equal(b.getBinding("chat1").sessionId, "ses_1");
  assert.equal(b.getBinding("chat1").title, "work");
});

test("unbind persists", () => {
  const file = tmpStateFile();
  const a = new State({ file }).load();
  a.setBinding("chat1", { sessionId: "ses_1", title: "t" });
  a.clearBinding("chat1");
  const b = new State({ file }).load();
  assert.equal(b.getBinding("chat1"), null);
});

test("log is capped at 200 entries and persists", () => {
  const file = tmpStateFile();
  const a = new State({ file }).load();
  for (let i = 0; i < 250; i++) a.appendLog({ chat: "c", dir: "in", text: `m${i}` });
  const b = new State({ file }).load();
  assert.equal(b.log.length, 200);
  assert.equal(b.log[0].text, "m50");
  assert.equal(b.log[199].text, "m249");
});

test("multiple chats keep separate bindings", () => {
  const state = new State({ file: tmpStateFile() }).load();
  state.setBinding("chatA", { sessionId: "ses_a", title: "a" });
  state.setBinding("chatB", { sessionId: "ses_b", title: "b" });
  assert.equal(state.getBinding("chatA").sessionId, "ses_a");
  assert.equal(state.getBinding("chatB").sessionId, "ses_b");
});

test("writes are atomic (no partial file left behind)", async () => {
  const file = tmpStateFile();
  const state = new State({ file }).load();
  state.setBinding("c", { sessionId: "s", title: "t" });
  assert.ok(!existsSync(`${file}.tmp`));
  const raw = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(raw.bindings.c.sessionId, "s");
});

test("corrupt state is moved aside and starts fresh", () => {
  const dir = mkdtempSync(join(tmpdir(), "wa-state-"));
  const file = join(dir, "state.json");
  writeFileSync(file, "{ not json");
  const state = new State({ file }).load();
  assert.equal(state.getBinding("c"), null);
  const leftovers = readdirSync(dir).filter((f) => f.startsWith("state.json.corrupt"));
  assert.equal(leftovers.length, 1);
});
