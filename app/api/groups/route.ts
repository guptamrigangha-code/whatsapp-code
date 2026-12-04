import { desc, eq } from "drizzle-orm";
import { getDb } from "../../../lib/db.ts";
import { groupMembers, groups } from "../../../lib/schema.ts";
import { requireAuth } from "../../../lib/api.ts";
import { badRequest, json, readJson, unauthorized } from "../../../lib/http.ts";

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const rows = getDb()
    .select({ group: groups, role: groupMembers.role })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.userId, auth.userId))
    .orderBy(desc(groups.createdAt))
    .all();
  return json({
    groups: rows.map((r) => ({
      id: r.group.id,
      name: r.group.name,
      mode: r.group.mode,
      ownerId: r.group.ownerId,
      harnessSessionId: r.group.harnessSessionId,
      role: r.role,
      createdAt: r.group.createdAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const body = await readJson(req);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const mode = body.mode;
  if (!name || name.length > 80) return badRequest("name required (1-80 characters)");
  if (mode !== "agent" && mode !== "llm") return badRequest("mode must be 'agent' or 'llm'");

  const db = getDb();
  const group = await db
    .insert(groups)
    .values({ name, mode, ownerId: auth.userId })
    .returning()
    .get();
  if (!group) return badRequest("could not create group");
  await db
    .insert(groupMembers)
    .values({ groupId: group.id, userId: auth.userId, role: "owner" });
  return json(
    { group: { id: group.id, name: group.name, mode: group.mode, ownerId: group.ownerId, harnessSessionId: group.harnessSessionId, createdAt: group.createdAt } },
    { status: 201 },
  );
}
