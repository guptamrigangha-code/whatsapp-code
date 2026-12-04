import { desc, eq } from "drizzle-orm";
import { getDb } from "../../../lib/db.ts";
import { groupMembers, groups } from "../../../lib/schema.ts";
import { requireAuth } from "../../../lib/api.ts";
import { runnerOnline } from "../../../lib/runner.ts";
import { badRequest, json, readJson, unauthorized } from "../../../lib/http.ts";

export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const rows = await (await getDb())
    .select({ group: groups, role: groupMembers.role })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(eq(groupMembers.userId, auth.userId))
    .orderBy(desc(groups.createdAt));
  // runner presence is per user: your fc polls for all your groups
  const runner = await runnerOnline(auth.userId);
  return json({
    runnerConnected: runner,
    groups: rows.map((r: { group: { id: string; name: string; mode: string; ownerId: string; harnessSessionId: string | null; createdAt: number }; role: string }) => ({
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

  const db = await getDb();
  const group = (await db
    .insert(groups)
    .values({ name, mode, ownerId: auth.userId })
    .returning())[0] ?? null;
  if (!group) return badRequest("could not create group");
  await db
    .insert(groupMembers)
    .values({ groupId: group.id, userId: auth.userId, role: "owner" });
  return json(
    { group: { id: group.id, name: group.name, mode: group.mode, ownerId: group.ownerId, harnessSessionId: group.harnessSessionId, createdAt: group.createdAt } },
    { status: 201 },
  );
}
