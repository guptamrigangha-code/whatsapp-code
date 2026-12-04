import { getDb } from "../../../lib/db.ts";
import { users } from "../../../lib/schema.ts";
import { requireAuth, publicUser } from "../../../lib/api.ts";
import { json, unauthorized } from "../../../lib/http.ts";
import { eq } from "drizzle-orm";

/** Who am I: works with a JWT or an API key. */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const user = (await (await getDb()).select().from(users).where(eq(users.id, auth.userId)))[0];
  if (!user) return unauthorized();
  return json({ user: publicUser(user) });
}
