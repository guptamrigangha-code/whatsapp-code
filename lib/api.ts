import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "./db.ts";
import { apiKeys, users } from "./schema.ts";
import { sha256, verifyAccessToken } from "./auth.ts";

export const API_KEY_PREFIX = "wbk_";

export type Auth =
  | { userId: string; via: "jwt" }
  | { userId: string; via: "apikey"; keyId: string };

/** Create a new API key. Returns the full key (shown to the user once). */
export function generateApiKey(): string {
  return API_KEY_PREFIX + randomBytes(24).toString("hex");
}

export function apiKeyPrefix(key: string): string {
  return key.slice(0, API_KEY_PREFIX.length + 8);
}

async function authByApiKey(token: string): Promise<Auth | null> {
  const db = await getDb();
  const row = (await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, sha256(token)), isNull(apiKeys.revokedAt))))[0] ?? null;
  if (!row) return null;
  await db
    .update(apiKeys)
    .set({ lastUsedAt: Date.now() })
    .where(eq(apiKeys.id, row.id));
  return { userId: row.userId, via: "apikey", keyId: row.id };
}

async function authByJwt(token: string): Promise<Auth | null> {
  const userId = await verifyAccessToken(token);
  return userId ? { userId, via: "jwt" } : null;
}

/**
 * Authenticate a request via `Authorization: Bearer ...`.
 * Accepts a JWT access token or a `wbk_...` API key.
 * Returns null when the caller is not authenticated.
 */
export async function requireAuth(req: Request): Promise<Auth | null> {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (token.startsWith(API_KEY_PREFIX)) return authByApiKey(token);
  return authByJwt(token);
}

/** Auth restricted to JWT sessions (e.g. API key management). */
export async function requireJwt(req: Request): Promise<Auth | null> {
  const auth = await requireAuth(req);
  return auth?.via === "jwt" ? auth : null;
}

/** Validate email/password shape. Returns an error message or null. */
export function validateCredentials(
  email: unknown,
  password: unknown,
): string | null {
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "valid email required";
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 200) {
    return "password must be 8-200 characters";
  }
  return null;
}

export function publicUser(user: { id: string; email: string }) {
  return { id: user.id, email: user.email };
}
