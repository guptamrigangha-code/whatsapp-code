import { getSqlite } from "../../../../lib/db.ts";
import { requireAuth } from "../../../../lib/api.ts";
import { json, unauthorized } from "../../../../lib/http.ts";

/** How long a runner holds a claimed message before it can be reclaimed. */
const LEASE_MS = 2 * 60 * 1000;

/**
 * Runner poll: claim the oldest unanswered user message (optionally within
 * one group) from the groups the API key's owner belongs to. Marks it
 * claimed with a lease timestamp so competing runners skip it.
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  if (auth.via !== "apikey") return unauthorized("runner endpoints require an API key");

  const url = new URL(req.url);
  const group = url.searchParams.get("group");

  const sqlite = getSqlite();
  const now = Date.now();
  // Strict per-group queue: a group's next message is claimable only when no
  // other message in that group is currently in flight (claimed, lease held).
  const row = sqlite
    .prepare(
      `SELECT m.* FROM messages m
       JOIN group_members gm ON gm.group_id = m.group_id
       WHERE gm.user_id = ?
         AND m.role = 'user'
         AND (m.status = 'pending' OR (m.status = 'claimed' AND m.lease_until IS NOT NULL AND m.lease_until < ?))
         AND NOT EXISTS (
           SELECT 1 FROM messages m2
           WHERE m2.group_id = m.group_id
             AND m2.id != m.id
             AND m2.status = 'claimed'
             AND m2.lease_until IS NOT NULL
             AND m2.lease_until > ?
         )
         ${group ? "AND m.group_id = ?" : ""}
       ORDER BY m.created_at ASC, m.id ASC
       LIMIT 1`,
    )
    .get(...(group ? [auth.userId, now, now, group] : [auth.userId, now, now])) as
    | { id: string; group_id: string; role: string; content: string; created_at: number }
    | undefined;

  if (!row) return json({ message: null, group: null });

  const claimed = sqlite
    .prepare(
      `UPDATE messages SET status = 'claimed', lease_until = ?
       WHERE id = ? AND (status = 'pending' OR (status = 'claimed' AND lease_until IS NOT NULL AND lease_until < ?))`,
    )
    .run(now + LEASE_MS, row.id, now);
  if (claimed.changes === 0) return json({ message: null, group: null });

  const groupRow = sqlite
    .prepare("SELECT id, name, mode, harness_session_id FROM groups WHERE id = ?")
    .get(row.group_id) as { id: string; name: string; mode: string; harness_session_id: string | null };

  return json({
    message: {
      id: row.id,
      groupId: row.group_id,
      role: row.role,
      content: row.content,
      createdAt: row.created_at,
    },
    group: {
      id: groupRow.id,
      name: groupRow.name,
      mode: groupRow.mode,
      sessionId: groupRow.harness_session_id,
    },
  });
}
