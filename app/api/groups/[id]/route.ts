import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { groups } from "../../../../lib/schema.ts";
import { requireAuth } from "../../../../lib/api.ts";
import { publish } from "../../../../lib/events.ts";
import { forbidden, json, notFound, unauthorized } from "../../../../lib/http.ts";

type Params = { params: Promise<{ id: string }> };

/** Delete a group. Owner only. Messages and memberships cascade. */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id } = await params;

  const db = await getDb();
  const group = (await db.select().from(groups).where(eq(groups.id, id)))[0] ?? null;
  if (!group) return notFound("group not found");
  if (group.ownerId !== auth.userId) return forbidden("only the owner can delete a group");

  await db.delete(groups).where(eq(groups.id, id));
  publish(id, "group.deleted", { id });

  return json({ ok: true });
}
