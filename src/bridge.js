import { parseCommand, HELP_TEXT } from "./commands.js";
import { splitText } from "./chunker.js";

const TYPING_INTERVAL_MS = 8000;
const SLOW_NOTE_MS = 60_000;
const PROMPT_TIMEOUT_MS = 15 * 60_000;
const PERMISSION_TIMEOUT_MS = 10 * 60_000;
const MODELS_SHOWN = 20;

/**
 * Core bridge: routes WhatsApp messages to OpenCode and replies back.
 *
 * Safety rules baked in:
 * - only the owner's number is answered, every other sender is silently dropped
 * - permission requests are never auto-approved; they go to WhatsApp as
 *   yes/no questions and time out as "no" after 10 minutes
 */
export class Bridge {
  constructor({ config, state, oc, wa, log, now = Date.now } = {}) {
    this.config = config;
    this.state = state;
    this.oc = oc;
    this.wa = wa;
    this.log = log ?? console;
    this.now = now;
    this.startedAt = this.now();
    /** chatKey -> { typingTimer, slowTimer } for the running prompt */
    this.running = new Map();
    /** sessionId -> { chatKey, requestID, timer } for pending permission asks */
    this.pendingPermissions = new Map();
    /** chatKey -> array of {requestID, sessionId} asked but not yet answered */
    this.permissionQueueByChat = new Map();
    this.oc?.on?.("permission.asked", (data) => this.onPermissionAsked(data));
  }

  /** Digits of a jid or sender, e.g. "919876543210@s.whatsapp.net" -> "919876543210". */
  static digits(jid) {
    return String(jid ?? "").split("@")[0].split(":")[0].replace(/\D/g, "");
  }

  /**
   * Owner check. Accepts:
   * - messages from the owner's number (sender matches)
   * - the owner's "message yourself" chat (fromMe and sent to the owner's jid)
   * Everything else, including all group traffic, is dropped.
   */
  isOwnerMessage({ jid, sender, fromMe }) {
    if (String(jid ?? "").endsWith("@g.us")) return false;
    const owner = this.config.ownerNumber;
    if (fromMe) return Bridge.digits(jid) === owner;
    return Bridge.digits(sender) === owner;
  }

  /**
   * Entry point for every inbound WhatsApp message.
   * Returns one of: "dropped", "replied", "sent" (for tests and logging).
   */
  async handleInbound(msg) {
    if (!this.isOwnerMessage(msg)) {
      this.log.debug?.(`dropped message from ${Bridge.digits(msg.sender) || "unknown"}`);
      return "dropped";
    }
    const { jid, text } = msg;
    this.state.appendLog({ chat: jid, dir: "in", text });

    if (this.pendingYesNo(jid)) {
      const handled = await this.answerPendingPermission(jid, text);
      if (handled) return "replied";
      // fall through: not a yes/no answer, treat as a normal message
    }

    const command = parseCommand(text);
    if (command) {
      await this.handleCommand(jid, command);
      return "replied";
    }
    return this.sendPrompt(jid, text);
  }

  // ---- commands ----

  async handleCommand(jid, command) {
    const handlers = {
      help: () => this.reply(jid, HELP_TEXT),
      status: () => this.cmdStatus(jid),
      sessions: () => this.cmdSessions(jid),
      bind: () => this.cmdBind(jid, command.arg),
      new: () => this.cmdNew(jid, command.arg),
      unbind: () => this.cmdUnbind(jid),
      model: () => this.cmdModel(jid, command.arg),
      models: () => this.cmdModels(jid),
      stop: () => this.cmdStop(jid),
    };
    const handler = handlers[command.name];
    if (!handler) {
      await this.reply(jid, `Unknown command /${command.name}. Try /help.`);
      return;
    }
    await handler();
  }

  async reply(jid, text) {
    for (const chunk of splitText(text)) {
      await this.wa.sendMessage(jid, chunk);
      this.state.appendLog({ chat: jid, dir: "out", text: chunk });
    }
  }

  async cmdStatus(jid) {
    const binding = this.state.getBinding(jid);
    const lines = [
      "*Bridge status*",
      `WhatsApp: ${this.wa.state ?? "unknown"}`,
      `Owner: ${this.config.ownerNumber}`,
      `OpenCode directory: ${this.config.opencodeDir}`,
      `Uptime: ${formatDuration(this.now() - this.startedAt)}`,
    ];
    if (binding) {
      let model = "";
      try {
        const session = await this.oc.getSession(binding.sessionId);
        if (session?.model) model = ` (${session.model.providerID}/${session.model.id})`;
        if (session?.title && session.title !== binding.title) {
          this.state.setBindingTitle(jid, session.title);
        }
      } catch (err) {
        model = ` (session unreachable: ${err.message})`;
      }
      lines.push(`Bound session: ${binding.title ?? binding.sessionId} (${binding.sessionId})${model}`);
    } else {
      lines.push("Bound session: none. Use /new or /sessions + /bind.");
    }
    const pending = this.pendingPermissions.size;
    if (pending) lines.push(`Pending permission requests: ${pending}`);
    await this.reply(jid, lines.join("\n"));
  }

  async cmdSessions(jid) {
    const sessions = await this.oc.listSessions(15);
    const items = (Array.isArray(sessions) ? sessions : sessions?.data ?? []).filter(
      (s) => !this.oc.directory || s.location?.directory === this.oc.directory,
    );
    if (!items.length) {
      await this.reply(jid, "No sessions yet. Use /new [title] to create one.");
      return;
    }
    const binding = this.state.getBinding(jid);
    const lines = ["*Recent sessions* (newest first)"];
    items.forEach((s, i) => {
      const bound = binding?.sessionId === s.id ? " ← bound" : "";
      const title = s.title || s.id;
      lines.push(`${i + 1}. ${title}${s.model ? ` [${s.model.providerID}/${s.model.id}]` : ""}${bound}`);
      lines.push(`   ${s.id}`);
    });
    await this.reply(jid, lines.join("\n"));
  }

  async cmdBind(jid, arg) {
    if (!arg) {
      await this.reply(jid, "Usage: /bind <number or session id>");
      return;
    }
    let session;
    if (/^\d+$/.test(arg)) {
      const sessions = await this.oc.listSessions(15);
      const items = (Array.isArray(sessions) ? sessions : sessions?.data ?? []).filter(
        (s) => !this.oc.directory || s.location?.directory === this.oc.directory,
      );
      const index = Number(arg) - 1;
      session = items[index];
      if (!session) {
        await this.reply(jid, `No session number ${arg}. Run /sessions first.`);
        return;
      }
    } else {
      try {
        session = await this.oc.getSession(arg);
      } catch (err) {
        await this.reply(jid, `Session not found: ${arg}`);
        return;
      }
    }
    this.state.setBinding(jid, { sessionId: session.id, title: session.title });
    await this.reply(
      jid,
      `Bound to "${session.title || session.id}" (${session.id}). Messages now go there.`,
    );
  }

  async cmdNew(jid, title) {
    const session = await this.oc.createSession({ title: title || undefined });
    this.state.setBinding(jid, { sessionId: session.id, title: session.title });
    await this.reply(
      jid,
      `New session "${session.title || session.id}" created and bound (${session.id}).`,
    );
  }

  async cmdUnbind(jid) {
    if (!this.state.getBinding(jid)) {
      await this.reply(jid, "Nothing bound. Use /new or /bind.");
      return;
    }
    this.state.clearBinding(jid);
    await this.reply(jid, "Binding removed. Messages will not be sent until /new or /bind.");
  }

  async cmdModel(jid, arg) {
    const binding = this.state.getBinding(jid);
    if (!binding) {
      await this.reply(jid, "No session bound. Use /new or /bind first.");
      return;
    }
    if (!arg) {
      const session = await this.oc.getSession(binding.sessionId);
      const m = session?.model;
      await this.reply(
        jid,
        m ? `Model: ${m.providerID}/${m.id}` : `Model: unknown (session has none set)`,
      );
      return;
    }
    const slash = arg.indexOf("/");
    if (slash <= 0) {
      await this.reply(jid, "Usage: /model <provider/model> — e.g. /model ibm/claude-sonnet-5-5. See /models.");
      return;
    }
    const providerID = arg.slice(0, slash);
    const modelID = arg.slice(slash + 1);
    try {
      await this.oc.setModel(binding.sessionId, providerID, modelID);
      await this.reply(jid, `Model set to ${providerID}/${modelID}.`);
    } catch (err) {
      await this.reply(jid, `Could not set model: ${err.message}`);
    }
  }

  async cmdModels(jid) {
    const models = await this.oc.listModels();
    const items = Array.isArray(models) ? models : models?.data ?? [];
    if (!items.length) {
      await this.reply(jid, "No models available.");
      return;
    }
    const lines = [`*Models* (showing ${Math.min(MODELS_SHOWN, items.length)} of ${items.length})`];
    for (const m of items.slice(0, MODELS_SHOWN)) {
      lines.push(`${m.providerID}/${m.modelID ?? m.id}${m.name ? ` — ${m.name}` : ""}`);
    }
    lines.push("Set with /model <provider/model>.");
    await this.reply(jid, lines.join("\n"));
  }

  async cmdStop(jid) {
    const binding = this.state.getBinding(jid);
    if (!binding) {
      await this.reply(jid, "No session bound, nothing to stop.");
      return;
    }
    const res = await this.oc.interrupt(binding.sessionId).catch((err) => ({ error: err.message }));
    const stopped = res && (res.interrupted === true || res.error === undefined);
    await this.reply(
      jid,
      res?.error
        ? `Stop failed: ${res.error}`
        : stopped
          ? "Stopped the running prompt."
          : "Nothing was running.",
    );
  }

  // ---- prompting ----

  async sendPrompt(jid, text) {
    const binding = this.state.getBinding(jid);
    if (!binding) {
      await this.reply(
        jid,
        "No OpenCode session bound to this chat. Use /new [title] or /sessions + /bind <n>.",
      );
      return "replied";
    }
    if (this.running.has(jid)) {
      await this.reply(jid, "A prompt is already running here. Wait or use /stop.");
      return "replied";
    }
    const since = this.now();
    const typingTimer = setInterval(() => {
      this.wa.sendTyping(jid).catch(() => {});
    }, TYPING_INTERVAL_MS);
    this.wa.sendTyping(jid).catch(() => {});
    const slowTimer = setTimeout(() => {
      this.wa.sendMessage(jid, "⏳ Still working on it…").catch(() => {});
    }, SLOW_NOTE_MS);
    this.running.set(jid, { typingTimer, slowTimer });
    try {
      await this.oc.prompt(binding.sessionId, text);
      const { outcome, text: answer } = await this.oc.waitExecution(binding.sessionId, {
        since,
        timeoutMs: PROMPT_TIMEOUT_MS,
      });
      if (outcome === "failed") {
        await this.reply(jid, "The prompt failed. Check the OpenCode session log.");
      } else if (outcome === "interrupted") {
        await this.reply(jid, "(stopped)");
      } else {
        const finalText = answer || (await this.oc.getAssistantText(binding.sessionId));
        await this.reply(jid, finalText || "(no text output)");
      }
      return "sent";
    } catch (err) {
      this.log.error?.(`prompt failed: ${err.message}`);
      await this.reply(jid, `Error: ${err.message}`);
      return "replied";
    } finally {
      this.endRunning(jid);
    }
  }

  endRunning(jid) {
    const r = this.running.get(jid);
    if (!r) return;
    clearInterval(r.typingTimer);
    clearTimeout(r.slowTimer);
    this.running.delete(jid);
  }

  // ---- permissions ----

  /** Normalize the permission.asked payload; shape varies, be defensive. */
  normalizePermission(data) {
    const p = data?.permission ?? data?.request ?? data ?? {};
    return {
      sessionID: data?.sessionID ?? p.sessionID,
      requestID: p.id ?? p.requestID,
      action: p.action ?? "unknown action",
      resources: p.resources ?? [],
      message: p.message ?? null,
    };
  }

  onPermissionAsked(data) {
    const p = this.normalizePermission(data);
    if (!p.sessionID || !p.requestID) return;
    const chatKey = this.chatForSession(p.sessionID);
    if (!chatKey) return; // not our bound session, ignore
    const timer = setTimeout(() => {
      this.resolvePermission(p.sessionID, "reject", "timed out");
      this.reply(chatKey, "🔐 Permission request timed out after 10 minutes — denied.").catch(() => {});
    }, PERMISSION_TIMEOUT_MS);
    this.pendingPermissions.set(p.sessionID, { chatKey, requestID: p.requestID, timer });
    const queue = this.permissionQueueByChat.get(chatKey) ?? [];
    queue.push(p);
    this.permissionQueueByChat.set(chatKey, queue);
    const lines = [
      "🔐 *OpenCode permission request*",
      p.message ?? `Action: ${p.action}`,
    ];
    if (p.resources?.length) {
      lines.push("Resources:\n" + p.resources.map((r) => `• ${r}`).join("\n"));
    }
    lines.push('Reply "yes" to allow once, "no" to deny. Auto-deny in 10 minutes.');
    this.reply(chatKey, lines.join("\n")).catch(() => {});
  }

  chatForSession(sessionId) {
    for (const [chatKey, binding] of Object.entries(this.state.bindings)) {
      if (binding.sessionId === sessionId) return chatKey;
    }
    return null;
  }

  pendingYesNo(jid) {
    return (this.permissionQueueByChat.get(jid) ?? []).length > 0;
  }

  /**
   * Handle yes/no while a permission request is pending for this chat.
   * Returns true when the message was consumed as an answer.
   */
  async answerPendingPermission(jid, text) {
    const answer = String(text ?? "").trim().toLowerCase();
    if (answer !== "yes" && answer !== "no" && answer !== "y" && answer !== "n") {
      return false;
    }
    const queue = this.permissionQueueByChat.get(jid) ?? [];
    const p = queue.shift();
    if (!p) return false;
    const allow = answer === "yes" || answer === "y";
    await this.resolvePermission(p.sessionID, allow ? "once" : "reject");
    await this.reply(jid, allow ? "✅ Allowed once." : "🚫 Denied.");
    return true;
  }

  async resolvePermission(sessionId, decision, message) {
    const pending = this.pendingPermissions.get(sessionId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingPermissions.delete(sessionId);
    try {
      await this.oc.replyPermission(sessionId, pending.requestID, decision, message);
    } catch (err) {
      this.log.warn?.(`permission reply failed: ${err.message}`);
    }
  }

  async stop() {
    for (const [sessionId] of this.pendingPermissions) {
      await this.resolvePermission(sessionId, "reject", "bridge stopped");
    }
    for (const [jid] of this.running) this.endRunning(jid);
  }
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h) return `${h}h ${m % 60}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}
