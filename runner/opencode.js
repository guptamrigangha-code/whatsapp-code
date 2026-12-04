/**
 * Minimal client for the local OpenCode v2 HTTP API (`opencode serve`).
 *
 * Auth: HTTP Basic, user "opencode", password printed by `opencode serve`
 * on stdout as "server password <value>". The password lives in memory
 * only and is never logged.
 *
 * Used endpoints:
 *   GET  /api/info
 *   GET  /api/session?limit&order&directory
 *   POST /api/session                     {title, location:{directory}}
 *   POST /api/session/{id}/prompt         {text}
 *   GET  /api/session/{id}/message
 *   GET  /api/event                       (SSE, "data: {json}" with type)
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

export class OpenCodeClient {
  constructor({ binPath, directory } = {}) {
    this.binPath = binPath;
    this.directory = directory;
    this.url = null;
    this.password = null;
    this.child = null;
    this.authHeader = null;
    this.sseController = null;
    this.sseClosed = false;
    /** sessionId -> latest assistant text */
    this.lastText = new Map();
    /** sessionId -> {outcome, at} of the latest execution end */
    this.lastOutcome = new Map();
    this.waiters = new Map();
  }

  async start() {
    const port = await freePort();
    await this.spawnServe(port);
    this.url = `http://127.0.0.1:${port}`;
    this.authHeader =
      "Basic " + Buffer.from(`opencode:${this.password}`).toString("base64");
    await this.waitReady();
    this.subscribeEvents();
  }

  async spawnServe(port) {
    const child = spawn(this.binPath, [
      "serve",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ]);
    this.child = child;
    child.stdout.on("data", (buf) => this.parseServeOutput(buf.toString()));
    const died = new Promise((_, reject) => {
      child.once("exit", (code) =>
        reject(new Error(`opencode serve exited early with code ${code}`)),
      );
    });
    const gotPassword = waitFor(
      () => this.password,
      20000,
      "opencode serve did not print its password in time",
    );
    await Promise.race([gotPassword, died]);
    child.removeAllListeners("exit");
  }

  parseServeOutput(text) {
    for (const line of text.split("\n")) {
      const m = line.match(/^server password (\S+)/);
      if (m) this.password = m[1];
    }
  }

  async waitReady() {
    const started = Date.now();
    for (;;) {
      try {
        const r = await fetch(`${this.url}/api/info`, {
          headers: { Authorization: this.authHeader },
        });
        if (r.ok) return;
      } catch {
        // not up yet
      }
      if (Date.now() - started > 30000) {
        throw new Error(`opencode api at ${this.url} not ready after 30s`);
      }
      await delay(250);
    }
  }

  async request(method, path, body) {
    const r = await fetch(`${this.url}${path}`, {
      method,
      headers: {
        Authorization: this.authHeader,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 200)}`);
    }
    if (r.status === 204) return null;
    const text = await r.text();
    if (!text) return null;
    const json = JSON.parse(text);
    return json && typeof json === "object" && "data" in json &&
      Object.keys(json).length === 1
      ? json.data
      : json;
  }

  async createSession({ title } = {}) {
    const body = { location: { directory: this.directory } };
    if (title) body.title = title;
    return this.request("POST", "/api/session", body);
  }

  async prompt(sessionId, text) {
    return this.request("POST", `/api/session/${sessionId}/prompt`, { text });
  }

  /**
   * Prompt and wait for the execution to finish. `since` (ms epoch) guards
   * against outcomes recorded before this prompt.
   */
  async promptAndWait(sessionId, text, timeoutMs = 15 * 60_000) {
    const since = Date.now();
    await this.prompt(sessionId, text);
    const outcome = await this.waitOutcome(sessionId, since, timeoutMs);
    let reply = this.lastText.get(sessionId) ?? "";
    if (!reply) reply = await this.fetchAssistantText(sessionId);
    return { outcome, text: reply };
  }

  waitOutcome(sessionId, since, timeoutMs) {
    const already = this.lastOutcome.get(sessionId);
    if (already && already.at >= since) {
      return Promise.resolve(already.outcome);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.removeWaiter(sessionId, waiter);
        reject(new Error(`execution of session timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      const waiter = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
      };
      this.pushWaiter(sessionId, waiter);
    });
  }

  pushWaiter(sessionId, waiter) {
    const list = this.waiters.get(sessionId) ?? [];
    list.push(waiter);
    this.waiters.set(sessionId, list);
  }

  removeWaiter(sessionId, waiter) {
    const list = this.waiters.get(sessionId) ?? [];
    const i = list.indexOf(waiter);
    if (i >= 0) list.splice(i, 1);
  }

  resolveWaiters(sessionId, outcome) {
    this.lastOutcome.set(sessionId, { outcome, at: Date.now() });
    const list = this.waiters.get(sessionId) ?? [];
    this.waiters.set(sessionId, []);
    for (const w of list) w.resolve(outcome);
  }

  /** Latest assistant text via the message API (fallback when SSE was missed). */
  async fetchAssistantText(sessionId) {
    const messages = await this.request("GET", `/api/session/${sessionId}/message`);
    const items = Array.isArray(messages) ? messages : (messages?.data ?? []);
    for (let i = items.length - 1; i >= 0; i--) {
      const m = items[i];
      if (m.type !== "assistant") continue;
      const text = (m.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("");
      if (text) return text;
    }
    return "";
  }

  subscribeEvents() {
    const controller = new AbortController();
    this.sseController = controller;
    const run = async () => {
      while (!this.sseClosed) {
        try {
          const r = await fetch(`${this.url}/api/event`, {
            headers: { Authorization: this.authHeader, Accept: "text/event-stream" },
            signal: controller.signal,
          });
          if (!r.ok || !r.body) throw new Error(`SSE status ${r.status}`);
          await this.readSSE(r.body);
        } catch (err) {
          if (this.sseClosed || controller.signal.aborted) return;
          await delay(2000);
        }
      }
    };
    run();
  }

  async readSSE(body) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        this.handleSSEBlock(block);
      }
    }
  }

  handleSSEBlock(block) {
    for (const line of block.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      let event;
      try {
        event = JSON.parse(line.slice(6));
      } catch {
        continue;
      }
      this.handleEvent(event);
    }
  }

  handleEvent(event) {
    const type = event?.type;
    const data = event?.data ?? {};
    const sessionId = data.sessionID;
    if (!type || !sessionId) return;
    switch (type) {
      case "session.text.ended":
        if (data.text) this.lastText.set(sessionId, data.text);
        break;
      case "session.execution.succeeded":
        this.resolveWaiters(sessionId, "succeeded");
        break;
      case "session.execution.failed":
        this.resolveWaiters(sessionId, "failed");
        break;
      case "session.execution.interrupted":
        this.resolveWaiters(sessionId, "interrupted");
        break;
      default:
        break;
    }
  }

  async stop() {
    this.sseClosed = true;
    this.sseController?.abort();
    for (const [, list] of this.waiters) {
      for (const w of list) w.resolve("stopped");
    }
    this.waiters.clear();
    if (this.child) {
      const child = this.child;
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 5000).unref?.();
      });
      this.child = null;
    }
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitFor(getter, timeoutMs, message) {
  const started = Date.now();
  return (function check() {
    const value = getter();
    if (value) return Promise.resolve(value);
    if (Date.now() - started > timeoutMs) return Promise.reject(new Error(message));
    return delay(100).then(check);
  })();
}
