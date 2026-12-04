import { and, asc, eq, gt, lt, or } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { groups, messages, groupMembers } from "../../../../lib/schema.ts";
import { requireAuth } from "../../../../lib/api.ts";
import { markRunnerPoll } from "../../../../lib/runner.ts";
import { json, unauthorized } from "../../../../lib/http.ts";

/** How long a runner holds a claimed message before it can be reclaimed. */
const LEASE_MS = 2 * 60 * 1000;

/**
 * Runner poll: claim the oldest unanswered user message (optionally within
 * one group) from the groups the API key's owner belongs to. Marks it
 * claimed with a lease timestamp so competing runners skip it.
 *
 * Strict per-group queue: a group's next message is claimable only when no
 * other message in that group is currently in flight (claimed, lease held).
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  if (auth.via !== "apikey") return unauthorized("runner endpoints require an API key");

  // record runner presence (throttled) even when nothing is claimable
  await markRunnerPoll(auth.userId);

  const url = new URL(req.url);
  const group = url.searchParams.get("group");

  const db = await getDb();
  const now = Date.now();

  // messages currently in flight (claimed with a live lease)
  const inflight = await db
    .select({ groupId: messages.groupId })
    .from(messages)
    .innerJoin(groupMembers, eq(groupMembers.groupId, messages.groupId))
    .where(
      and(
        eq(groupMembers.userId, auth.userId),
        eq(messages.status, "claimed"),
        gt(messages.leaseUntil, now),
      ),
    );
  const busyGroups = new Set(inflight.map((r: { groupId: string }) => r.groupId));

  // candidates: pending, or claimed with an expired lease
  const conditions = [
    eq(groupMembers.userId, auth.userId),
    eq(messages.role, "user"),
    or(
      eq(messages.status, "pending"),
      and(eq(messages.status, "claimed"), lt(messages.leaseUntil, now)),
    ),
  ];
  if (group) conditions.push(eq(messages.groupId, group));

  const candidates = await db
    .select({ message: messages, groupId: messages.groupId })
    .from(messages)
    .innerJoin(groupMembers, eq(groupMembers.groupId, messages.groupId))
    .where(and(...conditions))
    .orderBy(asc(messages.createdAt), asc(messages.id));

  const row = candidates.find((c: { groupId: string }) => !busyGroups.has(c.groupId));
  if (!row) return json({ message: null, group: null });

  // guarded claim: only wins if still pending or its lease is still expired
  const claimed = await db
    .update(messages)
    .set({ status: "claimed", leaseUntil: now + LEASE_MS })
    .where(
      and(
        eq(messages.id, row.message.id),
        or(
          eq(messages.status, "pending"),
          and(eq(messages.status, "claimed"), lt(messages.leaseUntil, now)),
        ),
      ),
    )
    .returning();
  if (claimed.length === 0) return json({ message: null, group: null });

  const groupRow = (await db
    .select()
    .from(groups)
    .where(eq(groups.id, row.groupId)))[0];

  return json({
    message: {
      id: row.message.id,
      groupId: row.message.groupId,
      role: row.message.role,
      content: row.message.content,
      createdAt: row.message.createdAt,
    },
    group: {
      id: groupRow.id,
      name: groupRow.name,
      mode: groupRow.mode,
      sessionId: groupRow.harnessSessionId,
    },
  });
}
