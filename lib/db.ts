import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema.ts";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type DB = BetterSQLite3Database<typeof schema>;

let sqlite: Database.Database | null = null;
let db: DB | null = null;

/**
 * SQLite via Drizzle. APP_DB_PATH defaults to data/app.db (git-ignored);
 * tests set APP_DB_PATH=":memory:" for an isolated per-process database.
 */
export function getDb(): DB {
  if (db) return db;
  const path = process.env.APP_DB_PATH ?? "data/app.db";
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  initTables(sqlite);
  db = drizzle(sqlite, { schema });
  return db;
}

/** Underlying better-sqlite3 handle, for raw queries and transactions. */
export function getSqlite(): Database.Database {
  getDb();
  return sqlite!;
}

const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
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
`;

function initTables(sqlite: Database.Database) {
  sqlite.exec(DDL);
  // Migration for databases created before harness_session_id existed.
  const columns = sqlite.pragma("table_info(groups)") as Array<{ name: string }>;
  if (!columns.some((c) => c.name === "harness_session_id")) {
    sqlite.exec("ALTER TABLE groups ADD COLUMN harness_session_id TEXT");
  }
}
