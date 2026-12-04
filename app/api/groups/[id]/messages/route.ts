import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../../../../../lib/db.ts";
import { groupMembers, groups, messages } from "../../../../../lib/schema.ts";
import { requireAuth } from "../../../../../lib/api.ts";
import { publicMessage } from "../../../../../lib/messages.ts";
import { publish } from "../../../../../lib/events.ts";
import { badRequest, json, notFound, readJson, unauthorized } from "../../../../../lib/http.ts";

type Params = { params: Promise<{ id: string }> };

async function memberGroup(userId: string, groupId: string) {
  const row = (await (await getDb())
    .select({ group: groups })
    .from(groupMembers)
    .innerJoin(groups, eq(groups.id, groupMembers.groupId))
    .where(and(eq(groupMembers.userId, userId), eq(groupMembers.groupId, groupId))))[0] ?? null;
  return row?.group ?? null;
}

export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id } = await params;
  const group = await memberGroup(auth.userId, id);
  if (!group) return notFound("group not found");
  const rows = await (await getDb())
    .select()
    .from(messages)
    .where(eq(messages.groupId, id))
    .orderBy(asc(messages.createdAt));
  return json({ group: { id: group.id, name: group.name, mode: group.mode, harnessSessionId: group.harnessSessionId }, messages: rows.map(publicMessage) });
}

export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id } = await params;
  const group = await memberGroup(auth.userId, id);
  if (!group) return notFound("group not found");
  const body = await readJson(req);
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content || content.length > 8000) return badRequest("content required (1-8000 characters)");

  const message = (await (await getDb())
    .insert(messages)
    .values({ groupId: id, role: "user", content, authorId: auth.userId, status: "pending" })
    .returning())[0] ?? null;
  if (!message) return badRequest("could not post message");
  publish(id, "message", publicMessage(message));
  return json({ message: publicMessage(message) }, { status: 201 });
}
