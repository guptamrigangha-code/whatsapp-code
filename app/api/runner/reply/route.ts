import { getSqlite } from "../../../../lib/db.ts";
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

  const sqlite = getSqlite();
  const row = sqlite
    .prepare(
      `SELECT m.* FROM messages m
       JOIN group_members gm ON gm.group_id = m.group_id
       WHERE m.id = ? AND gm.user_id = ?`,
    )
    .get(messageId, auth.userId) as
    | { id: string; group_id: string; role: string; status: string | null }
    | undefined;
  if (!row) return notFound("message not found");
  if (row.role !== "user") return badRequest("message is not a user message");
  if (row.status === "answered") return conflict("message already answered");

  const now = Date.now();
  const assistantId = crypto.randomUUID();
  const assistant = sqlite
    .prepare(
      `INSERT INTO messages (id, group_id, role, content, reply_to_id, created_at)
       VALUES (?, ?, 'assistant', ?, ?, ?)`,
    )
    .run(assistantId, row.group_id, content, row.id, now);
  if (assistant.changes === 0) return badRequest("could not post reply");

  sqlite
    .prepare("UPDATE messages SET status = 'answered', lease_until = NULL WHERE id = ?")
    .run(row.id);

  const published = {
    id: assistantId,
    groupId: row.group_id,
    role: "assistant",
    content,
    authorId: null,
    replyToId: row.id,
    createdAt: now,
  };
  publish(row.group_id, "message", published);

  return json(
    {
      message: published,
    },
    { status: 201 },
  );
}
