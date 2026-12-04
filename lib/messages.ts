import type { messages } from "./schema.ts";

export type MessageRow = typeof messages.$inferSelect;

export function publicMessage(m: MessageRow) {
  return {
    id: m.id,
    groupId: m.groupId,
    role: m.role,
    content: m.content,
    authorId: m.authorId,
    replyToId: m.replyToId,
    createdAt: m.createdAt,
    status: m.role === "user" ? (m.status ?? "answered") : undefined,
  };
}
