import { eq } from "drizzle-orm";
import { getDb } from "../../../../../lib/db.ts";
import { users } from "../../../../../lib/schema.ts";
import { issueOtp, isVerified, verificationRequired } from "../../../../../lib/otp.ts";
import { clientIp, rateLimit, tooManyRequests } from "../../../../../lib/ratelimit.ts";
import { json, notFound, readJson } from "../../../../../lib/http.ts";

/**
 * Resend the verification code. Rate limited to 3 per hour per IP — each
 * mail costs a real SMTP send.
 */
export async function POST(req: Request) {
  const limit = rateLimit(`verify-resend:${clientIp(req)}`, Number(process.env.VERIFY_RESEND_LIMIT ?? 3), 60 * 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit);

  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email) return json({ error: "email required" }, { status: 400 });

  const user = (await (await getDb()).select().from(users).where(eq(users.email, email)))[0] ?? null;
  if (!user) return notFound("account not found");
  if (!verificationRequired() || (await isVerified(user.id))) {
    return json({ ok: true, alreadyVerified: true });
  }

  const sent = await issueOtp(user.id, user.email);
  if (!sent) return json({ error: "could not send verification email" }, { status: 500 });
  return json({ ok: true });
}
