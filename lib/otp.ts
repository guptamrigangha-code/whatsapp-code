import { randomInt } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "./db.ts";
import { otpCodes, users } from "./schema.ts";
import { sha256 } from "./auth.ts";
import { sendVerificationEmail, smtpConfigured } from "./mailer.ts";

/**
 * Email OTP verification. Codes are 6 digits, hashed (sha256) in the
 * database, valid 10 minutes, max 5 wrong attempts. The latest code per
 * user wins; issuing a new one invalidates older ones.
 */

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Issue a fresh OTP for a user and email it. Returns true when the mail went out. */
export async function issueOtp(userId: string, email: string): Promise<boolean> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const db = await getDb();
  // older codes are dead
  await db.delete(otpCodes).where(eq(otpCodes.userId, userId));
  await db.insert(otpCodes).values({
    userId,
    codeHash: sha256(code),
    expiresAt: Date.now() + OTP_TTL_MS,
  });
  return sendVerificationEmail(email, code);
}

/**
 * Check a submitted code. On success the user is marked verified and true
 * is returned. Wrong or expired codes return false and burn an attempt.
 */
export async function verifyOtp(userId: string, code: string): Promise<boolean> {
  const db = await getDb();
  const row = (await db
    .select()
    .from(otpCodes)
    .where(eq(otpCodes.userId, userId))
    .orderBy(desc(otpCodes.createdAt)))[0] ?? null;
  if (!row) return false;

  if (row.expiresAt < Date.now() || row.attempts >= MAX_ATTEMPTS) {
    await db.delete(otpCodes).where(eq(otpCodes.id, row.id));
    return false;
  }

  if (row.codeHash !== sha256(code.trim())) {
    await db
      .update(otpCodes)
      .set({ attempts: row.attempts + 1 })
      .where(eq(otpCodes.id, row.id));
    return false;
  }

  await db.delete(otpCodes).where(eq(otpCodes.userId, userId));
  await db
    .update(users)
    .set({ verifiedAt: Date.now() })
    .where(eq(users.id, userId));
  return true;
}

export async function isVerified(userId: string): Promise<boolean> {
  const db = await getDb();
  const row = (await db
    .select({ verifiedAt: users.verifiedAt })
    .from(users)
    .where(eq(users.id, userId)))[0] ?? null;
  return Boolean(row?.verifiedAt);
}

/**
 * Registration policy: without SMTP there is nobody to send a code to, so
 * accounts are verified immediately (dev/tests). With SMTP, the account
 * starts unverified and must confirm an emailed code.
 */
export function verificationRequired(): boolean {
  return smtpConfigured();
}
