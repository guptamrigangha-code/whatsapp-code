import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from "node:fs";
import { dirname } from "node:path";

const MAX_LOG = 200;

/**
 * Persistent bridge state, stored as JSON at data/state.json.
 *
 * Shape:
 * {
 *   bindings: { "<chatKey>": { sessionId, title, boundAt } },
 *   log: [ { t, chat, dir, text }, ... ]   // capped at 200 entries
 * }
 */
export class State {
  constructor({ file = "data/state.json" } = {}) {
    this.file = file;
    this.bindings = {};
    this.log = [];
  }

  load() {
    if (!existsSync(this.file)) return this;
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8"));
      this.bindings = parsed.bindings ?? {};
      this.log = Array.isArray(parsed.log) ? parsed.log : [];
    } catch (err) {
      // Corrupt state must not kill the bridge: move it aside, start fresh.
      try {
        renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      } catch {}
      this.bindings = {};
      this.log = [];
    }
    return this;
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ bindings: this.bindings, log: this.log }, null, 2));
    renameSync(tmp, this.file);
  }

  getBinding(chatKey) {
    return this.bindings[chatKey] ?? null;
  }

  setBinding(chatKey, { sessionId, title }) {
    this.bindings[chatKey] = {
      sessionId,
      title: title ?? null,
      boundAt: this.bindings[chatKey]?.boundAt ?? Date.now(),
    };
    this.save();
    return this.bindings[chatKey];
  }

  setBindingTitle(chatKey, title) {
    const b = this.bindings[chatKey];
    if (b) {
      b.title = title;
      this.save();
    }
  }

  clearBinding(chatKey) {
    delete this.bindings[chatKey];
    this.save();
  }

  appendLog(entry) {
    this.log.push({ t: new Date().toISOString(), ...entry });
    if (this.log.length > MAX_LOG) this.log = this.log.slice(-MAX_LOG);
    this.save();
  }
}
