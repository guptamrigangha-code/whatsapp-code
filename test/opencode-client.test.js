import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { OpenCodeClient } from "../src/opencode.js";

/**
 * Integration test: the OpenCode client against a real locally spawned
 * `opencode serve`. Skipped when the binary is missing or when
 * RUN_INTEGRATION=0 is set.
 */
const binPath = process.env.OPENCODE_BIN_TEST ?? join(homedir(), ".opencode/bin/opencode");
const runIntegration = process.env.RUN_INTEGRATION !== "0" && existsSync(binPath);
const options = { timeout: 240_000 };

test("opencode client against a local serve", { skip: runIntegration ? false : "opencode binary not found", ...options }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wa-oc-"));
  mkdirSync(directory, { recursive: true });
  const oc = new OpenCodeClient({ binPath, directory, log: silentLog });
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
    return oc.stop();
  });

  await oc.start();
  assert.ok(oc.url.startsWith("http://127.0.0.1:"));

  // info / ready implies auth worked
  const info = await oc.request("GET", "/api/info");
  assert.ok(info?.version ?? info?.data?.version);

  // models
  const models = await oc.listModels();
  const modelItems = Array.isArray(models) ? models : models.data;
  assert.ok(modelItems.length > 0);
  assert.ok(modelItems[0].providerID);

  // default model exists
  const def = await oc.defaultModel();
  const defModel = Array.isArray(def) ? def[0] : def?.data ?? def;
  assert.ok(defModel?.modelID || defModel?.id);

  // create + prompt + wait for answer
  const session = await oc.createSession({ title: "bridge integration" });
  assert.ok(session.id?.startsWith("ses_"));
  t.after(() => oc.deleteSession(session.id).catch(() => {}));

  const marker = `BRIDGE_OK_${Date.now().toString(36)}`;
  const since = Date.now();
  await oc.prompt(session.id, `Reply with exactly: ${marker}`);
  const { outcome, text } = await oc.waitExecution(session.id, { since, timeoutMs: 120_000 });
  assert.equal(outcome, "succeeded");
  assert.ok(text.includes(marker), `answer should contain ${marker}, got: ${text.slice(0, 100)}`);

  // session list contains our session in our directory
  const sessions = await oc.listSessions(25);
  const items = Array.isArray(sessions) ? sessions : sessions.data;
  assert.ok(items.some((s) => s.id === session.id));

  // switch model to the default model (round-trips the endpoint)
  const target = defModel?.modelID ?? defModel?.id;
  await oc.setModel(session.id, defModel?.providerID ?? modelItems[0].providerID, target);
  const updated = await oc.getSession(session.id);
  const nowModel = Array.isArray(updated) ? updated[0]?.model : updated?.data?.model ?? updated?.model;
  assert.equal(nowModel?.id, target);

  // interrupt while a long prompt runs
  await oc.prompt(session.id, "Count slowly from 1 to 100000, one number per line, no skipping.");
  await new Promise((r) => setTimeout(r, 1500));
  const interrupted = await oc.interrupt(session.id);
  const res = await oc.waitExecution(session.id, { since: Date.now() - 1000, timeoutMs: 30_000 });
  assert.ok(["interrupted", "succeeded"].includes(res.outcome));
  assert.ok(interrupted === null || interrupted.interrupted !== false);
});

test("permission ask reaches the client event stream and a reply denies it", { skip: runIntegration ? false : "opencode binary not found", ...options }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "wa-oc-perm-"));
  // Project config that forces an ask before every shell command.
  writeFileSync(join(directory, "opencode.json"), JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    permissions: [{ action: "shell", resource: "*", effect: "ask" }],
  }));
  const oc = new OpenCodeClient({ binPath, directory, log: silentLog });
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
    return oc.stop();
  });
  await oc.start();

  const session = await oc.createSession({ title: "perm integration" });
  t.after(() => oc.deleteSession(session.id).catch(() => {}));

  const asked = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no permission.asked event within 60s")), 60_000);
    oc.on("permission.asked", (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  await oc.prompt(session.id, "Use the shell tool to run exactly: touch PERMISSION_PROBE_FILE. Do not explain.");
  const data = await asked;
  const requestID = data?.id ?? data?.permission?.id ?? data?.request?.id;
  const sessionId = data?.sessionID ?? session.id;
  assert.ok(requestID, `permission event has an id: ${JSON.stringify(data).slice(0, 200)}`);

  // deny it
  await oc.replyPermission(sessionId, requestID, "reject", "no");
  const res = await oc.waitExecution(sessionId, { since: Date.now() - 5000, timeoutMs: 120_000 });
  assert.ok(["succeeded", "failed"].includes(res.outcome));
  assert.ok(!existsSync(join(directory, "PERMISSION_PROBE_FILE")), "denied command must not have run");
});

const silentLog = { info() {}, warn() {}, error() {}, debug() {} };
