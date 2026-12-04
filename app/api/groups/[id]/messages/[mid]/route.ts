import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../../../lib/db.ts";
import { groupMembers, groups, messages } from "../../../../../../lib/schema.ts";
import { requireAuth } from "../../../../../../lib/api.ts";
import { publish } from "../../../../../../lib/events.ts";
import { forbidden, json, notFound, unauthorized } from "../../../../../../lib/http.ts";

type Params = { params: Promise<{ id: string; mid: string }> };

/**
 * Delete one message. Members may delete their own messages; the group
 * owner may delete any message (including runner replies).
 */
export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id, mid } = await params;

  const db = await getDb();
  const membership = (await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, auth.userId))))[0] ?? null;
  if (!membership) return notFound("group not found");

  const message = (await db.select().from(messages).where(eq(messages.id, mid)))[0] ?? null;
  if (!message || message.groupId !== id) return notFound("message not found");

  const group = (await db.select().from(groups).where(eq(groups.id, id)))[0] ?? null;
  const isOwner = group?.ownerId === auth.userId;
  const isAuthor = message.authorId === auth.userId;
  if (!isOwner && !isAuthor) return forbidden("you can only delete your own messages");

  await db.delete(messages).where(eq(messages.id, mid));
  publish(id, "message.deleted", { id: mid, groupId: id });

  return json({ ok: true });
}
