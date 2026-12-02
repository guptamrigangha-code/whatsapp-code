import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Minimal .env loader. Does not override variables already set in the
 * environment. Returns {} when the file is missing.
 */
export function parseEnvFile(file) {
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Load and validate configuration. Exits with a clear error when the owner
 * number is missing or malformed: the bridge must never guess who to answer.
 */
export function loadConfig(env = process.env) {
  const fileEnv = parseEnvFile(resolve(root, ".env"));
  const merged = { ...fileEnv, ...env };

  const ownerNumber = (merged.OWNER_NUMBER ?? "").replace(/\D/g, "");
  if (!ownerNumber) {
    console.error(
      "whatsapp-bridge: OWNER_NUMBER is missing.\n" +
        "Set it in .env (digits only, with country code, e.g. 919876543210).\n" +
        "Copy .env.example to .env and fill it in.",
    );
    process.exit(1);
  }

  return {
    root,
    ownerNumber,
    webPort: Number(merged.WEB_PORT || 3777),
    opencodeDir: merged.OPENCODE_DIR || resolve(homedir(), "Desktop/workspace/dev2-verify-2026"),
    opencodeBin: merged.OPENCODE_BIN || resolve(homedir(), ".opencode/bin/opencode"),
    waMock: (merged.WA_MOCK ?? "0") === "1",
    logLevel: merged.LOG_LEVEL || "info",
  };
}
