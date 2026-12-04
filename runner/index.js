#!/usr/bin/env node
/**
 * Runner: claims pending messages from the group-chat app and answers them
 * with a local backend, based on each group's mode:
 *
 *   agent -> `opencode serve` (spawned on 127.0.0.1, basic auth; the server
 *            password is read from stdout and never logged)
 *   llm   -> `ollama serve` /api/chat (must already be running locally)
 *
 * Env:
 *   APP_URL        base URL of the app (required)
 *   BRIDGE_API_KEY API key from the web UI /keys page (required)
 *   OPENCODE_BIN   opencode binary (default ~/.opencode/bin/opencode)
 *   OPENCODE_DIR   working directory for opencode sessions (optional)
 *   OLLAMA_URL     ollama base URL (default http://127.0.0.1:11434)
 *   OLLAMA_MODEL   model for llm groups (default: first installed model)
 *   POLL_MS        claim poll interval (default 3000)
 *
 * Never logs the API key or the opencode server password.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { OpenCodeClient } from "./opencode.js";

const APP_URL = (process.env.APP_URL ?? "").replace(/\/$/, "");
const API_KEY = process.env.BRIDGE_API_KEY || "";
const OPENCODE_BIN = (
  process.env.OPENCODE_BIN ?? join(homedir(), ".opencode/bin/opencode")
).replace(/^~/, homedir());
const OPENCODE_DIR = process.env.OPENCODE_DIR || undefined;
const OLLAMA_URL = (process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "";
const POLL_MS = Number(process.env.POLL_MS ?? 3000);

if (!APP_URL) {
  console.error("runner: APP_URL is required (e.g. http://127.0.0.1:3000)");
  process.exit(1);
}
if (!API_KEY) {
  console.error("runner: BRIDGE_API_KEY is required (create one at /keys)");
  process.exit(1);
}

let opencode = null;
const sessionByGroup = new Map();
let stopping = false;

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("runner: shutting down");
  try {
    await opencode?.stop();
  } catch {
    // already gone
  }
  process.exit(0);
}

async function api(path, init = {}) {
  const res = await fetch(`${APP_URL}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${API_KEY}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
  return res;
}

async function claim() {
  const res = await api("/api/runner/claim");
  if (res.status === 401) {
    console.error("runner: API key rejected (401). Create a valid key at /keys.");
    process.exit(1);
  }
  if (!res.ok) {
    console.error(`runner: claim failed: ${res.status}`);
    return null;
  }
  return await res.json();
}

async function reply(messageId, content) {
  const res = await api("/api/runner/reply", {
    method: "POST",
    body: JSON.stringify({ messageId, content }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`runner: reply failed: ${res.status} ${body.slice(0, 200)}`);
  }
}

// ---- agent mode (opencode) ----

async function ensureOpencode() {
  if (!opencode) {
    opencode = new OpenCodeClient({ binPath: OPENCODE_BIN, directory: OPENCODE_DIR });
    await opencode.start();
    console.log("runner: opencode serve started");
  }
  return opencode;
}

async function answerWithAgent(group, message) {
  const client = await ensureOpencode();
  let sessionId = sessionByGroup.get(group.id);
  if (!sessionId) {
    const session = await client.createSession({ title: `group:${group.name}` });
    sessionId = session?.id;
    if (!sessionId) throw new Error("could not create opencode session");
    sessionByGroup.set(group.id, sessionId);
  }
  const { outcome, text } = await client.promptAndWait(sessionId, message.content);
  if (outcome === "failed") {
    return `⚠️ agent execution failed. ${text}`.trim();
  }
  if (outcome === "interrupted") {
    return "⚠️ agent execution was interrupted.";
  }
  return text || "(no output from agent)";
}

// ---- llm mode (ollama) ----

async function ollamaModel() {
  if (OLLAMA_MODEL) return OLLAMA_MODEL;
  const res = await fetch(`${OLLAMA_URL}/api/tags`);
  if (!res.ok) throw new Error(`ollama /api/tags -> ${res.status}`);
  const data = await res.json();
  const model = data?.models?.[0]?.name;
  if (!model) throw new Error("no ollama models installed (set OLLAMA_MODEL)");
  return model;
}

async function answerWithLlm(group, message) {
  const historyRes = await api(`/api/groups/${group.id}/messages`);
  const history = historyRes.ok ? await historyRes.json() : { messages: [] };
  const msgs = (history.messages ?? [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content }));

  const model = await ollamaModel();
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, messages: msgs, stream: false }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ollama /api/chat -> ${res.status} ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const text = data?.message?.content;
  if (!text) throw new Error("ollama returned no message content");
  return text;
}

// ---- main loop ----

async function handle(claimed) {
  const { message, group } = claimed;
  if (!message || !group) return;
  console.log(`runner: claimed message in group "${group.name}" (${group.mode})`);
  let content;
  try {
    if (group.mode === "agent") {
      content = await answerWithAgent(group, message);
    } else if (group.mode === "llm") {
      content = await answerWithLlm(group, message);
    } else {
      content = `⚠️ unknown group mode "${group.mode}"`;
    }
  } catch (err) {
    const reason = err?.cause?.code ?? err?.message ?? "unknown error";
    console.error(`runner: backend error (${group.mode} mode): ${reason}`);
    content =
      group.mode === "llm"
        ? `⚠️ ollama is not available (${reason}). Install ollama, start \`ollama serve\`, or check OLLAMA_URL.`
        : `⚠️ opencode backend error: ${reason}`;
  }
  await reply(message.id, content);
  console.log(`runner: replied in group "${group.name}"`);
}

async function main() {
  console.log(`runner: polling ${APP_URL} every ${POLL_MS}ms`);
  for (;;) {
    if (stopping) return;
    try {
      const claimed = await claim();
      if (claimed?.message) {
        await handle(claimed);
      } else {
        await delay(POLL_MS);
      }
    } catch (err) {
      console.error(`runner: ${err?.message ?? err}`);
      await delay(POLL_MS);
    }
  }
}

main();
