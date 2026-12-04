/**
 * Dialect switch: Postgres when DATABASE_URL is set (Neon in production),
 * SQLite otherwise (local dev without a DB, and the test suite, which runs
 * on :memory:). The two schema files are kept in lockstep; the cast keeps
 * route code typed against the sqlite shapes, which are structurally
 * identical for everything we use.
 */
import * as pg from "./schema.pg.ts";
import * as sqlite from "./schema.sqlite.ts";

const usePg = Boolean(process.env.DATABASE_URL);

export const users = (usePg ? pg.users : sqlite.users) as unknown as typeof sqlite.users;
export const refreshTokens = (usePg ? pg.refreshTokens : sqlite.refreshTokens) as unknown as typeof sqlite.refreshTokens;
export const apiKeys = (usePg ? pg.apiKeys : sqlite.apiKeys) as unknown as typeof sqlite.apiKeys;
export const groups = (usePg ? pg.groups : sqlite.groups) as unknown as typeof sqlite.groups;
export const groupMembers = (usePg ? pg.groupMembers : sqlite.groupMembers) as unknown as typeof sqlite.groupMembers;
export const messages = (usePg ? pg.messages : sqlite.messages) as unknown as typeof sqlite.messages;
export const otpCodes = (usePg ? pg.otpCodes : sqlite.otpCodes) as unknown as typeof sqlite.otpCodes;
