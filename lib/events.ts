/**
 * Tiny in-process pub/sub for SSE. Routes that write messages publish here;
 * open /api/groups/:id/events streams receive them.
 */

type Subscriber = { send: (event: string, data: unknown) => void };

const subscribers = new Map<string, Set<Subscriber>>();

export function subscribe(groupId: string, sub: Subscriber): () => void {
  let set = subscribers.get(groupId);
  if (!set) {
    set = new Set();
    subscribers.set(groupId, set);
  }
  set.add(sub);
  return () => {
    set!.delete(sub);
    if (set!.size === 0) subscribers.delete(groupId);
  };
}

export function publish(groupId: string, event: string, data: unknown) {
  const set = subscribers.get(groupId);
  if (!set) return;
  for (const sub of set) {
    try {
      sub.send(event, data);
    } catch {
      // a dead stream is cleaned up by its own route handler
    }
  }
}
