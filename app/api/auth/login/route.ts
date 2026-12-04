import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { users } from "../../../../lib/schema.ts";
import { verifyPassword, issueRefreshToken, signAccessToken, refreshCookieHeader } from "../../../../lib/auth.ts";
import { publicUser } from "../../../../lib/api.ts";
import { badRequest, json, readJson, unauthorized } from "../../../../lib/http.ts";

export async function POST(req: Request) {
  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (typeof email !== "string" || !email || typeof password !== "string") {
    return badRequest("email and password required");
  }

  const user = getDb().select().from(users).where(eq(users.email, email)).get();
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return unauthorized("invalid email or password");
  }

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(user.id),
    issueRefreshToken(user.id),
  ]);
  return json(
    { user: publicUser(user), accessToken },
    { headers: { "set-cookie": refreshCookieHeader(refreshToken) } },
  );
}
