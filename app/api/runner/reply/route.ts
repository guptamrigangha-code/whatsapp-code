import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { groupMembers, messages } from "../../../../lib/schema.ts";
import { requireAuth } from "../../../../lib/api.ts";
import { publish } from "../../../../lib/events.ts";
import { badRequest, conflict, json, notFound, readJson, unauthorized } from "../../../../lib/http.ts";

/**
 * Runner reply: post the assistant answer for a claimed user message and
 * clear the lease. Marks the user message answered.
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  if (auth.via !== "apikey") return unauthorized("runner endpoints require an API key");

  const body = await readJson(req);
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!messageId) return badRequest("messageId required");
  if (!content || content.length > 16000) return badRequest("content required (1-16000 characters)");

  const db = await getDb();
  const row = (await db
    .select({ message: messages })
    .from(messages)
    .innerJoin(groupMembers, eq(groupMembers.groupId, messages.groupId))
    .where(and(eq(messages.id, messageId), eq(groupMembers.userId, auth.userId))))[0] ?? null;
  if (!row) return notFound("message not found");
  if (row.message.role !== "user") return badRequest("message is not a user message");
  if (row.message.status === "answered") return conflict("message already answered");

  const now = Date.now();
  const assistantId = crypto.randomUUID();
  const inserted = await db
    .insert(messages)
    .values({
      id: assistantId,
      groupId: row.message.groupId,
      role: "assistant",
      content,
      replyToId: row.message.id,
      createdAt: now,
    })
    .returning();
  if (inserted.length === 0) return badRequest("could not post reply");

  await db
    .update(messages)
    .set({ status: "answered", leaseUntil: null })
    .where(eq(messages.id, row.message.id));

  const published = {
    id: assistantId,
    groupId: row.message.groupId,
    role: "assistant",
    content,
    authorId: null,
    replyToId: row.message.id,
    createdAt: now,
  };
  publish(row.message.groupId, "message", published);

  return json({ message: published }, { status: 201 });
}
