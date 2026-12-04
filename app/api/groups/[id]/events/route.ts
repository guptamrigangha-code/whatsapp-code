import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../../lib/db.ts";
import { groupMembers } from "../../../../../lib/schema.ts";
import { requireAuth } from "../../../../../lib/api.ts";
import { subscribe } from "../../../../../lib/events.ts";
import { notFound, unauthorized } from "../../../../../lib/http.ts";

type Params = { params: Promise<{ id: string }> };

const HEARTBEAT_MS = 25 * 1000;
// Streams are closed after this even when healthy: the client reconnects.
// Keeps zombie connections from piling up behind proxies.
const MAX_STREAM_MS = 10 * 60 * 1000;

/**
 * SSE stream of group events ("message"). Auth like every other group route.
 * The browser side uses fetch-streaming (not EventSource) so the usual
 * Authorization header works with the memory-only access token.
 */
export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if (!auth) return unauthorized();
  const { id } = await params;
  const member = (await (await getDb())
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.userId, auth.userId), eq(groupMembers.groupId, id))))[0] ?? null;
  if (!member) return notFound("group not found");

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      const unsubscribe = subscribe(id, { send });
      const heartbeat = setInterval(() => write(`: ping\n\n`), HEARTBEAT_MS);
      const maxAge = setTimeout(() => cleanup(), MAX_STREAM_MS);

      function cleanup() {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(maxAge);
        unsubscribe();
        req.signal.removeEventListener("abort", cleanup);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }

      req.signal.addEventListener("abort", cleanup);
      send("ready", { groupId: id });
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store, no-transform",
      connection: "keep-alive",
    },
  });
}
