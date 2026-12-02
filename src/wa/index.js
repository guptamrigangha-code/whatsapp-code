import { MockWhatsApp } from "./mock.js";
import { BaileysWhatsApp } from "./baileys.js";

export function createWhatsApp({ mock, log, authDir }) {
  return mock ? new MockWhatsApp({ log }) : new BaileysWhatsApp({ log, authDir });
}

export { MockWhatsApp, BaileysWhatsApp };
