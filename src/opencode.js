import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Client for the local OpenCode v2 HTTP API (`opencode serve`).
 *
 * Auth: HTTP Basic, user "opencode", password printed by `opencode serve`
 * on stdout as "server password <value>". The password is kept in memory
 * only and never logged.
 *
 * The client can either spawn its own server on a free loopback port or
 * attach to an already running one (url + password).
 *
 * Used endpoints:
 *   GET    /api/info
 *   GET    /api/session?limit&order&directory
 *   POST   /api/session                     {title, location:{directory}}
 *   GET    /api/session/{id}
 *   DELETE /api/session/{id}
 *   POST   /api/session/{id}/prompt         {text}
 *   POST   /api/session/{id}/interrupt
 *   GET    /api/model?location[directory]
 *   GET    /api/model/default?location[directory]
 *   POST   /api/session/{id}/model          {model:{providerID,id}}
 *   GET    /api/permission/request?location[directory]
 *   GET    /api/session/{id}/permission
 *   POST   /api/session/{id}/permission/{requestID}/reply {decision}
 *   GET    /api/event                       (SSE, "data: {json}" with type)
 */
export class OpenCodeClient extends EventEmitter {
  constructor({ binPath, directory, url, password, log, spawn: spawnFn = spawn } = {}) {
    super();
    this.binPath = binPath;
    this.directory = directory;
    this.url = url ? url.replace(/\/$/, "") : null;
    this.password = password ?? null;
    this.external = Boolean(url);
    this.log = log ?? console;
    this.spawn = spawnFn;
    this.child = null;
    this.authHeader = null;
    this.sseController = null;
    this.sseClosed = false;
    /** sessionId -> latest assistant text (from session.text.ended events) */
    this.lastText = new Map();
    /** sessionId -> {outcome, at} of the latest execution end */
    this.lastOutcome = new Map();
    /** sessionId -> array of pending waiters */
    this.waiters = new Map();
  }

  async start() {
    if (!this.url) {
      const port = await freePort();
      await this.spawnServe(port);
      this.url = `http://127.0.0.1:${port}`;
    }
    this.authHeader =
      "Basic " + Buffer.from(`opencode:${this.password}`).toString("base64");
    await this.waitReady();
    this.subscribeEvents();
    this.log.info?.(`opencode api ready at ${this.url}`);
  }

  async spawnServe(port) {
    if (!this.binPath) throw new Error("OpenCodeClient: no binPath and no url");
    const child = this.spawn(this.binPath, [
      "serve",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(port),
    ]);
    this.child = child;
    child.stdout.on("data", (buf) => this.parseServeOutput(buf.toString()));
    child.stderr.on("data", (buf) =>
      this.log.debug?.(`opencode serve stderr: ${buf.toString().trim()}`),
    );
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
    child.once("exit", (code, signal) => {
      if (!this.sseClosed) this.log.warn?.(`opencode serve exited (code=${code} signal=${signal})`);
    });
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

  locationQuery() {
    return this.directory
      ? `location[directory]=${encodeURIComponent(this.directory)}`
      : "";
  }

  // ---- sessions ----

  async listSessions(limit = 25) {
    const q = new URLSearchParams({ limit: String(limit), order: "desc" });
    if (this.directory) q.set("directory", this.directory);
    return this.request("GET", `/api/session?${q}`);
  }

  async getSession(id) {
    return this.request("GET", `/api/session/${id}`);
  }

  async createSession({ title } = {}) {
    const body = { location: { directory: this.directory } };
    if (title) body.title = title;
    return this.request("POST", "/api/session", body);
  }

  async deleteSession(id) {
    return this.request("DELETE", `/api/session/${id}`);
  }

  // ---- prompting ----

  async prompt(sessionId, text) {
    return this.request("POST", `/api/session/${sessionId}/prompt`, { text });
  }

  async interrupt(sessionId) {
    return this.request("POST", `/api/session/${sessionId}/interrupt`);
  }

  /**
   * Wait until the current execution of `sessionId` ends. `since` (ms epoch)
   * guards against the race where execution finished before this call:
   * an outcome recorded at or after `since` resolves immediately.
   */
  async waitExecution(sessionId, { since = 0, timeoutMs = 15 * 60_000 } = {}) {
    const already = this.lastOutcome.get(sessionId);
    if (already && already.at >= since) {
      return { outcome: already.outcome, text: this.lastText.get(sessionId) ?? "" };
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.removeWaiter(sessionId, waiter);
        reject(new Error(`execution of ${sessionId} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      const waiter = { resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      } };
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
    for (const w of list) w.resolve({ outcome, text: this.lastText.get(sessionId) ?? "" });
  }

  /** Latest assistant text for a session: event-collected, API fallback. */
  async getAssistantText(sessionId) {
    const cached = this.lastText.get(sessionId);
    if (cached) return cached;
    const messages = await this.request("GET", `/api/session/${sessionId}/message`);
    const items = Array.isArray(messages) ? messages : (messages?.data ?? []);
    for (let i = items.length - 1; i >= 0; i--) {
      const m = items[i];
      if (m.type !== "assistant") continue;
      const text = (m.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("");
      if (text) {
        this.lastText.set(sessionId, text);
        return text;
      }
    }
    return "";
  }

  // ---- models ----

  async listModels() {
    const q = this.locationQuery();
    return this.request("GET", `/api/model${q ? "?" + q : ""}`);
  }

  async defaultModel() {
    const q = this.locationQuery();
    return this.request("GET", `/api/model/default${q ? "?" + q : ""}`);
  }

  async setModel(sessionId, providerID, modelID) {
    return this.request("POST", `/api/session/${sessionId}/model`, {
      model: { providerID, id: modelID },
    });
  }

  // ---- permissions ----

  async listPermissionRequests() {
    const q = this.locationQuery();
    return this.request("GET", `/api/permission/request${q ? "?" + q : ""}`);
  }

  async replyPermission(sessionId, requestID, decision, message) {
    return this.request(
      "POST",
      `/api/session/${sessionId}/permission/${requestID}/reply`,
      { decision, ...(message ? { message } : {}) },
    );
  }

  // ---- event stream ----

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
          this.log.warn?.(`SSE stream error, reconnecting: ${err.message}`);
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
    if (!type) return;
    const data = event.data ?? {};
    const sessionId = data.sessionID;
    switch (type) {
      case "session.text.ended":
        if (sessionId && data.text) this.lastText.set(sessionId, data.text);
        break;
      case "session.execution.succeeded":
        if (sessionId) this.resolveWaiters(sessionId, "succeeded");
        break;
      case "session.execution.failed":
        if (sessionId) this.resolveWaiters(sessionId, "failed");
        break;
      case "session.execution.interrupted":
        if (sessionId) this.resolveWaiters(sessionId, "interrupted");
        break;
      default:
        break;
    }
    this.emit("event", event);
    this.emit(type, data, event);
  }

  async stop() {
    this.sseClosed = true;
    this.sseController?.abort();
    for (const [sessionId, list] of this.waiters) {
      for (const w of list) w.resolve({ outcome: "stopped", text: "" });
    }
    this.waiters.clear();
    if (this.child && !this.external) {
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
