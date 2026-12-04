import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../../../lib/db.ts";
import { apiKeys } from "../../../lib/schema.ts";
import { generateApiKey, apiKeyPrefix, requireJwt } from "../../../lib/api.ts";
import { sha256 } from "../../../lib/auth.ts";
import { badRequest, json, readJson, unauthorized } from "../../../lib/http.ts";

// API key management is JWT-only: never with an API key.

export async function GET(req: Request) {
  const auth = await requireJwt(req);
  if (!auth) return unauthorized();
  const rows = await (await getDb())
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.userId, auth.userId))
    .orderBy(desc(apiKeys.createdAt));
  return json({
    keys: rows.map((k: { id: string; name: string; prefix: string; lastUsedAt: number | null; createdAt: number; revokedAt: number | null }) => ({
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
      revokedAt: k.revokedAt,
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireJwt(req);
  if (!auth) return unauthorized();
  const body = await readJson(req);
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 80)
      : "default";

  const key = generateApiKey();
  const row = (await (await getDb())
    .insert(apiKeys)
    .values({
      userId: auth.userId,
      name,
      prefix: apiKeyPrefix(key),
      keyHash: sha256(key),
    })
    .returning())[0] ?? null;
  if (!row) return badRequest("could not create key");

  // Full key is returned exactly once; only the hash is stored.
  return json(
    { key: { id: row.id, name: row.name, prefix: row.prefix, createdAt: row.createdAt }, apiKey: key },
    { status: 201 },
  );
}
