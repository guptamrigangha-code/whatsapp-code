import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { users } from "../../../../lib/schema.ts";
import { hashPassword, issueRefreshToken, signAccessToken, refreshCookieHeader } from "../../../../lib/auth.ts";
import { validateCredentials, publicUser } from "../../../../lib/api.ts";
import { badRequest, conflict, forbidden, json, readJson, unauthorized } from "../../../../lib/http.ts";
import { clientIp, rateLimit, tooManyRequests } from "../../../../lib/ratelimit.ts";
import { isVerified, issueOtp, verificationRequired } from "../../../../lib/otp.ts";

export async function POST(req: Request) {
  // registration policy: set REGISTRATION_OPEN=false to make sign-up
  // invite-only (existing accounts and API keys keep working)
  if (process.env.REGISTRATION_OPEN === "false") {
    return forbidden("registration is disabled on this server");
  }

  const limit = rateLimit(`register:${clientIp(req)}`, Number(process.env.REGISTER_RATE_LIMIT ?? 5), 60 * 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit);

  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  const invalid = validateCredentials(email, password);
  if (invalid) return badRequest(invalid);

  const db = await getDb();
  const existing = (await db.select().from(users).where(eq(users.email, email)))[0] ?? null;
  if (existing) return conflict("email already registered");

  const user = (await db
    .insert(users)
    .values({
      email,
      passwordHash: await hashPassword(password as string),
      // without SMTP there is no code to send: verify immediately
      verifiedAt: verificationRequired() ? null : Date.now(),
    })
    .returning())[0] ?? null;
  if (!user) return unauthorized("registration failed");

  if (verificationRequired()) {
    const sent = await issueOtp(user.id, user.email);
    if (!sent) return unauthorized("could not send verification email");
    return json({ needsVerification: true, email: user.email }, { status: 201 });
  }

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(user.id),
    issueRefreshToken(user.id),
  ]);
  return json(
    { user: publicUser(user), accessToken },
    { status: 201, headers: { "set-cookie": refreshCookieHeader(refreshToken) } },
  );
}
