import { EventEmitter } from "node:events";

/**
 * Mock WhatsApp layer. Same interface as the Baileys adapter, but nothing
 * ever touches the real network. Used for tests and for trying the bridge
 * without scanning a QR code.
 *
 * Emits:
 *   "message" { jid, sender, fromMe, text }
 *   "status"  { state: "qr" | "connecting" | "connected" | "disconnected", qr? }
 *
 * Test hooks:
 *   receive({ from, text, fromMe })  simulate an inbound message
 *   login()                          simulate the owner scanning the QR
 *   sent, typing                     outbound records for assertions
 */
export class MockWhatsApp extends EventEmitter {
  constructor({ log } = {}) {
    super();
    this.log = log ?? console;
    this.state = "qr";
    this.qr = `mock-qr-${Math.random().toString(36).slice(2, 10)}`;
    this.sent = [];
    this.typing = [];
  }

  async start() {
    this.emit("status", { state: "qr", qr: this.qr });
  }

  async login() {
    this.state = "connected";
    this.qr = null;
    this.emit("status", { state: "connected" });
  }

  async logout() {
    this.state = "qr";
    this.qr = `mock-qr-${Math.random().toString(36).slice(2, 10)}`;
    this.emit("status", { state: "qr", qr: this.qr });
  }

  /** Simulate an inbound message from a phone number (digits). */
  async receive({ from, text, fromMe = false, jid } = {}) {
    const sender = `${from}@s.whatsapp.net`;
    this.emit("message", {
      jid: jid ?? sender,
      sender,
      fromMe,
      text,
    });
  }

  async sendMessage(jid, text) {
    this.sent.push({ jid, text, at: Date.now() });
  }

  async sendTyping(jid) {
    this.typing.push({ jid, at: Date.now() });
  }

  async stop() {
    this.state = "disconnected";
  }
}
