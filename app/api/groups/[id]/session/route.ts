import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../../lib/db.ts";
import { groupMembers, groups } from "../../../../../lib/schema.ts";
import { requireAuth } from "../../../../../lib/api.ts";
import { badRequest, json, notFound, readJson, unauthorized } from "../../../../../lib/http.ts";

type Params = { params: Promise<{ id: string }> };

/**
 * Bind or unbind a group's harness session. Body: { sessionId } to bind,
 * { sessionId: null } to clear. Works with a JWT or an API key, member only.
 */
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id } = await params;
  const body = await readJson(req);

  let sessionId: string | null = null;
  if (body.sessionId !== null && body.sessionId !== undefined) {
    if (typeof body.sessionId !== "string" || !body.sessionId.trim()) {
      return badRequest("sessionId must be a non-empty string or null");
    }
    sessionId = body.sessionId.trim().slice(0, 200);
  }

  const db = await getDb();
  const member = (await db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, id), eq(groupMembers.userId, auth.userId))))[0] ?? null;
  if (!member) return notFound("group not found");

  const group = (await db
    .update(groups)
    .set({ harnessSessionId: sessionId })
    .where(eq(groups.id, id))
    .returning())[0] ?? null;
  if (!group) return notFound("group not found");

  return json({
    group: {
      id: group.id,
      name: group.name,
      mode: group.mode,
      ownerId: group.ownerId,
      harnessSessionId: group.harnessSessionId,
      createdAt: group.createdAt,
    },
  });
}
