import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "web");

/**
 * Local control UI. Bound to 127.0.0.1 only — no login needed.
 * Serves web/index.html plus a small JSON API used by its JS.
 */
export class WebServer {
  constructor({ config, state, oc, wa, bridge, log }) {
    this.config = config;
    this.state = state;
    this.oc = oc;
    this.wa = wa;
    this.bridge = bridge;
    this.log = log ?? console;
    this.server = null;
    this.ownerJid = `${config.ownerNumber}@s.whatsapp.net`;
  }

  async listen(port = this.config.webPort) {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        this.log.error?.(`web error: ${err.message}`);
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      });
    });
    await new Promise((resolvePromise, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", resolvePromise);
    });
    this.log.info?.(`web ui on http://127.0.0.1:${port}`);
    return this.server;
  }

  async handle(req, res) {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => {
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(body));
    };

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const html = await readFile(resolve(webRoot, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/status") {
      const binding = this.state.getBinding(this.ownerJid);
      let model = null;
      let title = binding?.title ?? null;
      if (binding) {
        try {
          const session = await this.oc.getSession(binding.sessionId);
          model = session?.model ? `${session.model.providerID}/${session.model.id}` : null;
          title = session?.title ?? title;
        } catch (err) {
          model = null;
          title = `${title ?? binding.sessionId} (unreachable)`;
        }
      }
      return json(200, {
        wa: {
          state: this.wa.state ?? "unknown",
          qr: this.wa.state === "qr" ? (this.wa.qr ?? null) : null,
          mock: this.wa.constructor?.name === "MockWhatsApp",
        },
        ownerNumber: this.config.ownerNumber,
        ownerAllowList: [this.config.ownerNumber],
        opencode: {
          url: this.oc.url ?? null,
          directory: this.oc.directory ?? null,
        },
        binding: binding ? { sessionId: binding.sessionId, title, model } : null,
        pendingPermissions: this.bridge.pendingPermissions.size,
        runningPrompts: this.bridge.running.size,
        uptimeS: Math.floor((Date.now() - this.bridge.startedAt) / 1000),
      });
    }

    if (req.method === "GET" && url.pathname === "/api/qr") {
      if (this.wa.state !== "qr" || !this.wa.qr) return json(404, { error: "no qr" });
      const png = await QRCode.toBuffer(this.wa.qr, { margin: 2, width: 320 });
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
      res.end(png);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/sessions") {
      const sessions = await this.oc.listSessions(25);
      const items = (Array.isArray(sessions) ? sessions : sessions?.data ?? []).map((s) => ({
        id: s.id,
        title: s.title || s.id,
        model: s.model ? `${s.model.providerID}/${s.model.id}` : null,
        directory: s.location?.directory ?? null,
      }));
      return json(200, { sessions: items });
    }

    if (req.method === "GET" && url.pathname === "/api/models") {
      const models = await this.oc.listModels();
      const items = (Array.isArray(models) ? models : models?.data ?? []).map((m) => ({
        providerID: m.providerID,
        modelID: m.modelID ?? m.id,
        name: m.name ?? null,
      }));
      return json(200, { models: items });
    }

    if (req.method === "GET" && url.pathname === "/api/log") {
      return json(200, { log: this.state.log.slice(-200) });
    }

    if (req.method === "POST") {
      const body = await readBody(req);
      if (url.pathname === "/api/bind") {
        if (!body.sessionId) return json(400, { error: "sessionId required" });
        try {
          const session = await this.oc.getSession(body.sessionId);
          this.state.setBinding(this.ownerJid, {
            sessionId: session.id,
            title: session.title,
          });
          return json(200, { ok: true });
        } catch (err) {
          return json(404, { error: `session not found: ${body.sessionId}` });
        }
      }
      if (url.pathname === "/api/unbind") {
        this.state.clearBinding(this.ownerJid);
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/new") {
        const session = await this.oc.createSession({ title: body.title || undefined });
        this.state.setBinding(this.ownerJid, { sessionId: session.id, title: session.title });
        return json(200, { ok: true, sessionId: session.id });
      }
      if (url.pathname === "/api/model") {
        const binding = this.state.getBinding(this.ownerJid);
        if (!binding) return json(400, { error: "no session bound" });
        if (!body.providerID || !body.modelID) {
          return json(400, { error: "providerID and modelID required" });
        }
        await this.oc.setModel(binding.sessionId, body.providerID, body.modelID);
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/stop") {
        const binding = this.state.getBinding(this.ownerJid);
        if (!binding) return json(400, { error: "no session bound" });
        const res = await this.oc.interrupt(binding.sessionId).catch((err) => ({ error: err.message }));
        return json(200, res ?? { ok: true });
      }
      if (url.pathname === "/api/mock-login" && this.wa.login) {
        await this.wa.login();
        return json(200, { ok: true });
      }
      if (url.pathname === "/api/test-send") {
        await this.wa.sendMessage(this.ownerJid, "Bridge test: this message was sent from the web UI.");
        this.state.appendLog?.({ dir: "out", chat: this.ownerJid, text: "Bridge test: this message was sent from the web UI." });
        return json(200, { ok: true });
      }
    }

    json(404, { error: "not found" });
  }

  close() {
    return new Promise((resolve) => this.server?.close(resolve));
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on("end", () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    });
    req.on("error", reject);
  });
}
