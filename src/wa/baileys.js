import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  jidNormalizedUser,
} from "baileys";
import qrcode from "qrcode";

const RECONNECT_MIN_MS = 2000;
const RECONNECT_MAX_MS = 30000;

/**
 * Real WhatsApp link via Baileys, as a linked device on the owner's number.
 *
 * Emits:
 *   "message" { jid, sender, fromMe, text }   direct chats only, never groups
 *   "status"  { state: "qr" | "connecting" | "connected" | "disconnected", qr? }
 *
 * Credentials live in auth/ (git-ignored); after the first QR scan a restart
 * reconnects without a new scan. Drops reconnect with exponential backoff.
 */
export class BaileysWhatsApp extends EventEmitter {
  constructor({ authDir = "auth", log, logger } = {}) {
    super();
    this.authDir = authDir;
    this.log = log ?? console;
    // Baileys wants a pino-style logger; keep it quiet, we log ourselves.
    this.baileysLogger = logger ?? { level: "silent", child: () => this.baileysLogger };
    this.sock = null;
    this.state = "disconnected";
    this.qr = null;
    this.reconnectAttempts = 0;
    this.stopped = false;
    this.reconnectTimer = null;
  }

  async start() {
    mkdirSync(this.authDir, { recursive: true });
    await this.connect();
  }

  async connect() {
    if (this.stopped) return;
    const { state: authState, saveCreds } = await useMultiFileAuthState(this.authDir);
    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      // offline is fine, Baileys falls back to its baked-in version
    }
    this.emit("status", { state: "connecting" });
    this.sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: authState.creds, keys: authState.keys },
      printQRInTerminal: false,
      logger: this.baileysLogger,
    });
    this.sock.ev.on("creds.update", saveCreds);
    this.sock.ev.on("connection.update", (update) => this.onConnectionUpdate(update));
    this.sock.ev.on("messages.upsert", (upsert) => this.onMessagesUpsert(upsert));
  }

  onConnectionUpdate({ connection, qr, lastDisconnect, receivedPendingNotifications }) {
    if (qr) {
      this.state = "qr";
      this.qr = qr;
      this.emit("status", { state: "qr", qr });
      // Also show it in the terminal next to the web UI.
      qrcode.toString(qr, { type: "terminal", small: true }).then((ascii) => {
        console.log("\n" + ascii + "\nScan this QR with WhatsApp → Linked devices.\n");
      }).catch(() => {});
    }
    if (connection === "connecting") {
      this.emit("status", { state: "connecting" });
    }
    if (connection === "open") {
      this.state = "connected";
      this.qr = null;
      this.reconnectAttempts = 0;
      this.emit("status", { state: "connected" });
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      this.log.warn?.(
        `whatsapp connection closed (reason=${code ?? "?"}${loggedOut ? ", logged out" : ""})`,
      );
      if (this.stopped) return;
      if (loggedOut) {
        this.state = "disconnected";
        this.emit("status", { state: "disconnected" });
        this.log.error?.("logged out: delete auth/ and scan a new QR to continue");
        return;
      }
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    this.emit("status", { state: "connecting" });
    const backoff = Math.min(
      RECONNECT_MIN_MS * 2 ** this.reconnectAttempts,
      RECONNECT_MAX_MS,
    );
    this.reconnectAttempts += 1;
    this.log.info?.(`reconnecting whatsapp in ${backoff}ms (attempt ${this.reconnectAttempts})`);
    this.reconnectTimer = setTimeout(() => {
      this.connect().catch((err) => {
        this.log.error?.(`reconnect failed: ${err.message}`);
        this.scheduleReconnect();
      });
    }, backoff);
  }

  onMessagesUpsert({ messages, type }) {
    if (type !== "notify") return;
    for (const m of messages) this.handleMessage(m);
  }

  handleMessage(m) {
    const jid = m.key?.remoteJid;
    if (!jid) return;
    // Direct chats only: drop groups, broadcasts and status.
    if (jid.endsWith("@g.us") || jid.endsWith("@broadcast") || jid === "status@broadcast") {
      return;
    }
    const text = extractText(m);
    if (!text) return;
    const sender = jidNormalizedUser(m.key.participant || jid);
    this.emit("message", { jid, sender, fromMe: Boolean(m.key.fromMe), text });
  }

  async sendMessage(jid, text) {
    await this.sock.sendMessage(jid, { text });
  }

  async sendTyping(jid) {
    await this.sock.sendPresenceUpdate("composing", jid);
  }

  async stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.sock) {
      try {
        await this.sock.logout();
      } catch {
        try {
          this.sock.end(undefined);
        } catch {}
      }
    }
    this.state = "disconnected";
    this.emit("status", { state: "disconnected" });
  }
}

function extractText(m) {
  const msg = m.message;
  if (!msg) return "";
  return (
    msg.conversation ??
    msg.extendedTextMessage?.text ??
    msg.imageMessage?.caption ??
    msg.videoMessage?.caption ??
    ""
  );
}
