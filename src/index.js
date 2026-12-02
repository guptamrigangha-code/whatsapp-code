import pino from "pino";
import { loadConfig } from "./config.js";
import { State } from "./state.js";
import { OpenCodeClient } from "./opencode.js";
import { createWhatsApp } from "./wa/index.js";
import { Bridge } from "./bridge.js";
import { WebServer } from "./web.js";

async function main() {
  const config = loadConfig();
  const log = pino({ level: config.logLevel });

  const state = new State({ file: `${config.root}/data/state.json` });
  state.load();
  const oc = new OpenCodeClient({
    binPath: config.opencodeBin,
    directory: config.opencodeDir,
    log,
  });
  const wa = createWhatsApp({ mock: config.waMock, log, authDir: `${config.root}/auth` });
  const bridge = new Bridge({ config, state, oc, wa, log });
  const web = new WebServer({ config, state, oc, wa, bridge, log });

  wa.on("message", (msg) => {
    bridge.handleInbound(msg).catch((err) => log.error({ err: err.message }, "inbound failed"));
  });
  wa.on("status", (s) => log.info({ state: s.state }, "whatsapp status"));

  await oc.start();
  await wa.start();
  await web.listen(config.webPort);

  const shutdown = async (signal) => {
    log.info({ signal }, "shutting down");
    await bridge.stop().catch(() => {});
    await web.close().catch(() => {});
    await wa.stop().catch(() => {});
    await oc.stop().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("whatsapp-bridge failed to start:", err.message);
  process.exit(1);
});
