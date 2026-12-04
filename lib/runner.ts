import { eq } from "drizzle-orm";
import { getDb } from "./db.ts";
import { users } from "./schema.ts";

/**
 * Runner (fc) presence. A runner polls /api/runner/claim every few seconds;
 * the timestamp of the last poll says whether one is connected. Writes are
 * throttled in-process so a 3s poll does not hammer the database.
 */

const THROTTLE_MS = 30 * 1000;
/** A runner is considered online if it polled within this window. */
export const RUNNER_ONLINE_MS = 60 * 1000;

const lastWrite = new Map<string, number>();

export async function markRunnerPoll(userId: string): Promise<void> {
  const now = Date.now();
  const prev = lastWrite.get(userId) ?? 0;
  if (now - prev < THROTTLE_MS) return;
  lastWrite.set(userId, now);
  const db = await getDb();
  await db.update(users).set({ runnerPolledAt: now }).where(eq(users.id, userId));
}

export async function runnerOnline(userId: string): Promise<boolean> {
  const db = await getDb();
  const row = (await db
    .select({ runnerPolledAt: users.runnerPolledAt })
    .from(users)
    .where(eq(users.id, userId)))[0] ?? null;
  if (!row?.runnerPolledAt) return false;
  return Date.now() - row.runnerPolledAt < RUNNER_ONLINE_MS;
}
