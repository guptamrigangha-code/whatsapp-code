import Database from "better-sqlite3";
import { drizzle as drizzleSqlite, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.ts";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Database access. Postgres (Neon) when DATABASE_URL is set — that is the
 * production path. SQLite otherwise: local dev without a database and the
 * test suite (APP_DB_PATH=":memory:").
 *
 * Route code is written dialect-agnostic: query builders are awaited
 * directly (no .get()/.all()/.run(), which are sqlite-only), so the same
 * statement works on both drivers.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DB = any; // BetterSQLite3Database | PostgresJsDatabase

let sqliteDb: Database.Database | null = null;
let pgPool: ReturnType<typeof postgres> | null = null;
let db: DB | null = null;
let pgReady: Promise<void> | null = null;

export async function getDb(): Promise<DB> {
  if (db) return db;
  if (process.env.DATABASE_URL) {
    const url = process.env.DATABASE_URL;
    // Neon (and any hosted PG) need TLS; a local postgres does not.
    const ssl = url.includes("localhost") || url.includes("127.0.0.1") ? undefined : "require";
    pgPool = postgres(url, { ssl, max: 10 });
    db = drizzlePg(pgPool, { schema });
    // schema creation must finish before the first query runs
    pgReady = initPgSchema(pgPool);
    await pgReady;
  } else {
    const path = process.env.APP_DB_PATH ?? "data/app.db";
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true });
    }
    sqliteDb = new Database(path);
    sqliteDb.pragma("journal_mode = WAL");
    sqliteDb.pragma("foreign_keys = ON");
    initTables(sqliteDb);
    db = drizzleSqlite(sqliteDb, { schema });
  }
  return db;
}

/** Close connections (used by the test runner between files, if needed). */
export async function closeDb() {
  if (pgPool) await pgPool.end();
  if (sqliteDb) sqliteDb.close();
  db = null;
  pgPool = null;
  sqliteDb = null;
}

const SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  runner_polled_at INTEGER,
  verified_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (email);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS refresh_tokens_hash_unique ON refresh_tokens (token_hash);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'default',
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_hash_unique ON api_keys (key_hash);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'agent',
  harness_session_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  author_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  reply_to_id TEXT,
  status TEXT,
  lease_until INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_group_created_idx ON messages (group_id, created_at);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS otp_codes_user_idx ON otp_codes (user_id);
`;

const PG_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  runner_polled_at BIGINT,
  verified_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (email);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS refresh_tokens_hash_unique ON refresh_tokens (token_hash);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'default',
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  last_used_at BIGINT,
  created_at BIGINT NOT NULL,
  revoked_at BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS api_keys_hash_unique ON api_keys (key_hash);

CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'agent',
  harness_session_id TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS groups_owner_idx ON groups (owner_id);

CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  author_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  reply_to_id TEXT,
  status TEXT,
  lease_until BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_group_created_idx ON messages (group_id, created_at);

CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS otp_codes_user_idx ON otp_codes (user_id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS verified_at BIGINT;
`;

function initTables(sqlite: Database.Database) {
  sqlite.exec(SQLITE_DDL);
  // Migration for databases created before harness_session_id existed.
  const columns = sqlite.pragma("table_info(groups)") as Array<{ name: string }>;
  if (!columns.some((c) => c.name === "harness_session_id")) {
    sqlite.exec("ALTER TABLE groups ADD COLUMN harness_session_id TEXT");
  }
  const userColumns = sqlite.pragma("table_info(users)") as Array<{ name: string }>;
  if (!userColumns.some((c) => c.name === "runner_polled_at")) {
    sqlite.exec("ALTER TABLE users ADD COLUMN runner_polled_at INTEGER");
  }
  if (!userColumns.some((c) => c.name === "verified_at")) {
    sqlite.exec("ALTER TABLE users ADD COLUMN verified_at INTEGER");
  }
}

function initPgSchema(pool: ReturnType<typeof postgres>): Promise<void> {
  return pool
    .unsafe(PG_DDL + "\nALTER TABLE users ADD COLUMN IF NOT EXISTS runner_polled_at BIGINT;")
    .then(() => undefined)
    .catch((err) => {
      console.error("pg schema init failed:", err.message);
    });
}
