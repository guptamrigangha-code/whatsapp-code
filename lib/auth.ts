import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { eq, lt } from "drizzle-orm";
import { getDb } from "./db.ts";
import { refreshTokens } from "./schema.ts";

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const REFRESH_COOKIE = "wb_refresh";

let jwtSecret: Uint8Array | null = null;

/**
 * JWT signing secret from JWT_SECRET. A random process-lifetime fallback
 * keeps dev/tests working without config, but sessions die on restart and
 * it must never be relied on in production. The value is never logged.
 */
function getJwtSecret(): Uint8Array {
  if (!jwtSecret) {
    const raw = process.env.JWT_SECRET;
    if (raw && raw.length >= 32) {
      jwtSecret = new TextEncoder().encode(raw);
    } else {
      jwtSecret = randomBytes(32);
    }
  }
  return jwtSecret;
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signAccessToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(getJwtSecret());
}

export async function verifyAccessToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

/**
 * Issue a new refresh token: random value returned to the caller (set as an
 * httpOnly cookie), sha256 stored in the database. Rotation = delete the old
 * row, insert a new one.
 */
export async function issueRefreshToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const db = await getDb();
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: sha256(token),
    expiresAt: Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000,
  });
  // opportunistic cleanup of expired tokens
  await db.delete(refreshTokens).where(lt(refreshTokens.expiresAt, Date.now()));
  return token;
}

/** Look up a refresh token; returns the userId if valid and unexpired. */
export async function consumeRefreshToken(token: string): Promise<string | null> {
  const db = await getDb();
  const row = (await db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256(token))))[0] ?? null;
  if (!row) return null;
  await db.delete(refreshTokens).where(eq(refreshTokens.id, row.id));
  if (row.expiresAt < Date.now()) return null;
  return row.userId;
}

export async function revokeRefreshToken(token: string): Promise<void> {
  await (await getDb())
    .delete(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256(token)));
}

export function refreshCookieHeader(token: string): string {
  const attrs = [
    `${REFRESH_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${REFRESH_TOKEN_TTL_SECONDS}`,
  ];
  if (process.env.NODE_ENV === "production") attrs.push("Secure");
  return attrs.join("; ");
}

export function clearRefreshCookieHeader(): string {
  const attrs = [`${REFRESH_COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (process.env.NODE_ENV === "production") attrs.push("Secure");
  return attrs.join("; ");
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.get("cookie") ?? "";
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}
