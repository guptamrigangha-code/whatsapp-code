import { eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { users } from "../../../../lib/schema.ts";
import { hashPassword, issueRefreshToken, signAccessToken, refreshCookieHeader } from "../../../../lib/auth.ts";
import { validateCredentials, publicUser } from "../../../../lib/api.ts";
import { badRequest, conflict, json, readJson, unauthorized } from "../../../../lib/http.ts";

export async function POST(req: Request) {
  const body = await readJson(req);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  const invalid = validateCredentials(email, password);
  if (invalid) return badRequest(invalid);

  const db = getDb();
  const existing = db.select().from(users).where(eq(users.email, email)).get();
  if (existing) return conflict("email already registered");

  const user = await db
    .insert(users)
    .values({ email, passwordHash: await hashPassword(password as string) })
    .returning()
    .get();
  if (!user) return unauthorized("registration failed");

  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken(user.id),
    issueRefreshToken(user.id),
  ]);
  return json(
    { user: publicUser(user), accessToken },
    { status: 201, headers: { "set-cookie": refreshCookieHeader(refreshToken) } },
  );
}
