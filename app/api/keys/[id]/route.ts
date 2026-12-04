import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../lib/db.ts";
import { apiKeys } from "../../../../lib/schema.ts";
import { requireJwt } from "../../../../lib/api.ts";
import { json, notFound, unauthorized } from "../../../../lib/http.ts";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireJwt(req);
  if (!auth) return unauthorized();
  const { id } = await params;
  // Hard delete: revoked keys are gone for good, they never linger in the list.
  const row = (await (await getDb())
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.userId, auth.userId)))
    .returning())[0] ?? null;
  if (!row) return notFound("key not found");
  return json({ key: { id: row.id, name: row.name, prefix: row.prefix } });
}
