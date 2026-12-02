import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { State } from "../src/state.js";
import { Bridge } from "../src/bridge.js";
import { MockWhatsApp } from "../src/wa/mock.js";

export const OWNER = "919876543210";
export const STRANGER = "447700900123";

/**
 * In-memory OpenCode client stub. Same surface as OpenCodeClient, plus
 * `calls` for assertions and helpers to fake execution and permissions.
 */
export class FakeOC extends EventEmitter {
  constructor({ directory = "/tmp/project" } = {}) {
    super();
    this.directory = directory;
    this.url = "http://127.0.0.1:1";
    this.sessions = [];
    this.nextId = 1;
    this.calls = [];
    this.defaultModelRef = { providerID: "ibm", id: "claude-sonnet-5-5" };
    this.modelList = [
      { providerID: "ibm", modelID: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      { providerID: "opencode", modelID: "grok-4", name: "Grok 4" },
    ];
    this.lastText = new Map();
  }

  /**
   * Same contract as OpenCodeClient.waitExecution: resolves on the next
   * execution end event for the session, with the collected assistant text.
   */
  waitExecution(sessionId, { timeoutMs = 15 * 60_000 } = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`execution of ${sessionId} timed out`));
      }, timeoutMs);
      const done = (outcome) => {
        cleanup();
        resolve({ outcome, text: this.lastText.get(sessionId) ?? "" });
      };
      const on = (type, handler) => this.on(type, handler);
      const handlers = [
        ["session.execution.succeeded", (d) => d.sessionID === sessionId && done("succeeded")],
        ["session.execution.failed", (d) => d.sessionID === sessionId && done("failed")],
        ["session.execution.interrupted", (d) => d.sessionID === sessionId && done("interrupted")],
      ];
      const cleanup = () => {
        clearTimeout(timer);
        for (const [type, handler] of handlers) this.off(type, handler);
      };
      for (const [type, handler] of handlers) on(type, handler);
    });
  }

  record(name, ...args) {
    this.calls.push({ name, args });
  }

  async listSessions(limit) {
    this.record("listSessions", limit);
    return this.sessions.slice(0, limit);
  }

  async getSession(id) {
    this.record("getSession", id);
    const s = this.sessions.find((x) => x.id === id);
    if (!s) throw new Error(`GET /api/session/${id} -> 404`);
    return s;
  }

  async createSession({ title } = {}) {
    this.record("createSession", title);
    const session = {
      id: `ses_fake_${this.nextId++}`,
      title: title ?? null,
      model: { ...this.defaultModelRef },
      location: { directory: this.directory },
    };
    this.sessions.unshift(session);
    return session;
  }

  async deleteSession(id) {
    this.record("deleteSession", id);
    this.sessions = this.sessions.filter((s) => s.id !== id);
  }

  async prompt(sessionId, text) {
    this.record("prompt", sessionId, text);
    return { id: `msg_${sessionId}` };
  }

  async interrupt(sessionId) {
    this.record("interrupt", sessionId);
    return { interrupted: true };
  }

  async listModels() {
    this.record("listModels");
    return this.modelList;
  }

  async defaultModel() {
    return this.defaultModelRef;
  }

  async setModel(sessionId, providerID, modelID) {
    this.record("setModel", sessionId, providerID, modelID);
    const s = this.sessions.find((x) => x.id === sessionId);
    if (s) s.model = { providerID, id: modelID };
  }

  async replyPermission(sessionId, requestID, decision, message) {
    this.record("replyPermission", sessionId, requestID, decision, message);
  }

  async listPermissionRequests() {
    return [];
  }

  /** Fake a completed execution, like the SSE stream would. */
  finishExecution(sessionId, text) {
    if (text) this.lastText.set(sessionId, text);
    this.emit("session.text.ended", { sessionID: sessionId, text });
    this.emit("session.execution.succeeded", { sessionID: sessionId });
  }

  async getAssistantText(sessionId) {
    this.record("getAssistantText", sessionId);
    return this.lastText.get(sessionId) ?? "";
  }

  /** Fake a failed execution. */
  failExecution(sessionId) {
    this.emit("session.execution.failed", { sessionID: sessionId });
  }

  /** Fake a permission ask, like the SSE stream would. */
  askPermission(sessionId, request) {
    this.emit("permission.asked", { sessionID: sessionId, ...request });
  }
}

export function makeBridge({ oc, wa, config } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wa-bridge-test-"));
  const state = new State({ file: join(dir, "state.json") });
  state.load();
  const fakeOc = oc ?? new FakeOC();
  const mockWa = wa ?? new MockWhatsApp();
  const bridge = new Bridge({
    config: config ?? {
      ownerNumber: OWNER,
      opencodeDir: fakeOc.directory,
    },
    state,
    oc: fakeOc,
    wa: mockWa,
  });
  return { bridge, state, oc: fakeOc, wa: mockWa, dir };
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
