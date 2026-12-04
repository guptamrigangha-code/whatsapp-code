import { sqliteTable, text, integer, uniqueIndex, index, primaryKey } from "drizzle-orm/sqlite-core";

/**
 * Portable schema: text UUID primary keys, epoch-ms integer timestamps.
 * Swapping to Neon Postgres later is a driver + column-type change, not a
 * redesign.
 */

export const users = sqliteTable(
  "users",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    // last time a runner (fc) polled this user's claim endpoint
    runnerPolledAt: integer("runner_polled_at"),
    // set once the email address was verified via OTP (null = unverified)
    verifiedAt: integer("verified_at"),
    createdAt: integer("created_at")
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [uniqueIndex("users_email_unique").on(t.email)],
);

export const refreshTokens = sqliteTable(
  "refresh_tokens",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // sha256 hex of the token; the raw token exists only in the user's cookie
    tokenHash: text("token_hash").notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at")
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [uniqueIndex("refresh_tokens_hash_unique").on(t.tokenHash)],
);

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull().default("default"),
    // visible prefix, e.g. "wbk_a1b2c3d4"
    prefix: text("prefix").notNull(),
    // sha256 hex of the full key; the full key is shown only once on creation
    keyHash: text("key_hash").notNull(),
    lastUsedAt: integer("last_used_at"),
    createdAt: integer("created_at")
      .notNull()
      .$defaultFn(() => Date.now()),
    revokedAt: integer("revoked_at"),
  },
  (t) => [uniqueIndex("api_keys_hash_unique").on(t.keyHash)],
);

export const groups = sqliteTable("groups", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // "agent" (opencode) or "llm" (ollama)
  mode: text("mode").notNull().default("agent"),
  // harness session this group is bound to, e.g. an opencode session id
  harnessSessionId: text("harness_session_id"),
  createdAt: integer("created_at")
    .notNull()
    .$defaultFn(() => Date.now()),
});

export const groupMembers = sqliteTable(
  "group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    joinedAt: integer("joined_at")
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] })],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    groupId: text("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    // "user" or "assistant"
    role: text("role").notNull(),
    content: text("content").notNull(),
    authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
    // for assistant rows: the user message this answers
    replyToId: text("reply_to_id"),
    // user rows only: pending -> claimed -> answered
    status: text("status"),
    // epoch ms until which a runner holds the claim on this message
    leaseUntil: integer("lease_until"),
    createdAt: integer("created_at")
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [index("messages_group_created_idx").on(t.groupId, t.createdAt)],
);

export const otpCodes = sqliteTable(
  "otp_codes",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // sha256 hex of the 6-digit code; the raw code lives only in the email
    codeHash: text("code_hash").notNull(),
    expiresAt: integer("expires_at").notNull(),
    // wrong-entry counter: after 5 attempts the code is dead
    attempts: integer("attempts").notNull().default(0),
    createdAt: integer("created_at")
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [index("otp_codes_user_idx").on(t.userId)],
);
