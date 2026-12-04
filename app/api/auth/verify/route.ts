import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { users } from "../../../../lib/schema.ts";
import { verifyOtp } from "../../../../lib/otp.ts";
import { issueRefreshToken, signAccessToken, refreshCookieHeader } from "../../../../lib/auth.ts";
import { publicUser } from "../../../../lib/api.ts";
import { clientIp, rateLimit, tooManyRequests } from "../../../../lib/ratelimit.ts";
import { badRequest, json, notFound, readJson, unauthorized } from "../../../../lib/http.ts";

/**
 * Confirm an emailed OTP. On success the account is verified and the normal
 * login tokens are issued, so the user lands straight in the app.
 */
export async function POST(req: Request) {
  // brute-force protection: 10 attempts per minute per IP
  const limit = rateLimit(`verify:${clientIp(req)}`, Number(process.env.VERIFY_RATE_LIMIT ?? 10), 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit);

  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!email || !/^\d{6}$/.test(code)) return badRequest("email and 6-digit code required");

  const user = (await (await getDb()).select().from(users).where(eq(users.email, email)))[0] ?? null;
  if (!user) return notFound("account not found");

  const ok = await verifyOtp(user.id, code);
  if (!ok) return unauthorized("invalid or expired code");

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(user.id),
    issueRefreshToken(user.id),
  ]);
  return json(
    { user: publicUser(user), accessToken },
    { headers: { "set-cookie": refreshCookieHeader(refreshToken) } },
  );
}
