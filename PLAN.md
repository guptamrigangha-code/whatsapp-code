# Production readiness plan

Review date: 2026-12-12. Read `AGENTS.md` first; its rules override this plan.
Work only on branch `whatsapp-development`. No remotes, no pushes, no commands
against production (Vercel, Neon prod, Netlify, Cloudflare). Never print or
commit secrets; `.env` stays git-ignored.

## Current state

- `npm test`: 50/50 pass, but only on in-memory SQLite. The Postgres path
  (the production path) has no tests.
- `next build`: passes.
- `tsc --noEmit`: 3 errors, all in `test/auth.test.ts` (lines 114, 115, 137:
  `last` possibly undefined).
- `npm audit --omit=dev`: 3 vulnerabilities (PostCSS via `next@15.5.29`).
  The suggested fix is a breaking upgrade to Next 16.
- `fc/` (Go CLI) has no tests. `go vet` is clean.
- Git tree clean, no remotes.

Verdict: fine for one user on one instance. Not ready for Vercel + Neon.
The main gaps are runner claim/lease bugs and state that lives in one
process.

## How to work through this plan

- One phase at a time, in order. Commit per logical step with a Conventional
  Commits message.
- Each phase ends with: `npm test` green, `npx tsc --noEmit` clean,
  `git status` clean, `git remote -v` empty.
- Add a test for every bug fixed. Concurrency fixes need a concurrent test.
- Do not change behaviour that the acceptance checks in `BRIEF.md` rely on.

---

## Phase 1: Foundations

### 1.1 Fail closed on config (`lib/auth.ts`, `lib/otp.ts`, `lib/mailer.ts`)
- `getJwtSecret()` must throw in production (`NODE_ENV=production`) when
  `JWT_SECRET` is missing or shorter than 32 chars. Keep the random fallback
  for dev and tests only.
- Add an explicit `REQUIRE_EMAIL_VERIFICATION` setting. In production, refuse
  to start if verification is required but SMTP vars are missing. Today a typo
  in an SMTP var silently auto-verifies every account.
- The `test` script in `package.json` must set `DATABASE_URL=` (empty) so an
  exported `DATABASE_URL` can never point tests at a real database.
- Use separate Neon branches for dev and prod. The local `.env` has a
  `DATABASE_URL`, so `next dev` hits it. Document this in the README.

### 1.2 Migrations (`lib/db.ts`, `lib/schema*.ts`)
- The schema exists in three hand-synced copies: `schema.sqlite.ts`,
  `schema.pg.ts`, and the DDL strings in `lib/db.ts`. Replace the runtime DDL
  with drizzle-kit migrations (`drizzle.config.ts`, a `migrations/` folder).
- Run migrations as an explicit deploy step. A failed migration must fail
  loudly. Remove the `catch` that only calls `console.error` in
  `initPgSchema`.
- `getDb()` has a race: a concurrent second caller returns `db` before the
  schema is ready. Fix with a single init promise.
- Add missing indexes (both dialects):
  - `group_members(user_id)`
  - `messages(status, lease_until)`
  - `refresh_tokens(user_id)`
  - `api_keys(user_id)`
  - `groups(owner_id)` (missing in the SQLite DDL)
- Connection pool: `max: 10` per instance will exhaust Neon on Vercel. Use
  `DATABASE_URL_POOLED` (already in `.env`, currently unused) with `max` 1-3
  and `prepare: false`.
- Import `better-sqlite3` lazily so production does not load it.

### 1.3 Tooling
- Fix the 3 `tsc` errors in `test/auth.test.ts`.
- Add a `typecheck` script. Add CI config (kept local, no remote): `tsc`,
  SQLite tests, Postgres tests (docker or a throwaway Neon branch), `go vet`,
  `go test`.
- Add a Postgres test mode: same test files run against `DATABASE_URL` from a
  throwaway database, never from `.env`.

---

## Phase 2: Runner correctness

Files: `app/api/runner/claim/route.ts`, `app/api/runner/reply/route.ts`,
`fc/commands.go`, `lib/runner.ts`.

### 2.1 Lease heartbeat
- The server lease is 2 minutes (`LEASE_MS`). `fc` allows a job 15 minutes
  and never renews the lease. A long agent run is reclaimed and run a second
  time, so the agent executes shell commands twice.
- Add `POST /api/runner/extend` `{messageId}` (API key only, guarded on
  `status='claimed'`). `fc` calls it about every 30s while a job runs.
- Keep a hard upper bound on total job time.

### 2.2 Atomic claim
- Claim reads the busy groups, then updates. Two runners can both claim
  messages in the same group.
- Replace with one statement. On Postgres: `UPDATE messages ... WHERE id =
  (SELECT ... WHERE NOT EXISTS (in-flight message in same group) ORDER BY
  created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING ...`. Keep an
  equivalent, tested path for SQLite.
- Test: fire N concurrent claims, assert each group never has two in-flight
  messages and no message is claimed twice.

### 2.3 Atomic reply
- Reply does check-then-insert, so a double reply is possible. In one
  transaction: update the user message with a guard (`status='claimed'`),
  and insert the assistant message only if that update changed a row.
- Return 409 for the loser. Test with two concurrent replies.

### 2.4 Poll cost
- Every poll does several queries plus a `lastUsedAt` write on the API key.
  Throttle the `lastUsedAt` write (like `markRunnerPoll`).
- `fc` should back off when idle: 3s while active, growing to 15-30s when
  nothing arrives, resetting on a claim.
- `lib/runner.ts` throttle is per process (`lastWrite` map). That is fine
  for presence, but note it in a comment.

---

## Phase 3: Multi-instance behaviour

### 3.1 SSE without in-process pub/sub (`lib/events.ts`, events route)
- `lib/events.ts` keeps subscribers in memory. On Vercel, a message posted on
  instance A never reaches a stream held by instance B.
- Make the SSE handler poll the DB every 1-2s for rows newer than the
  last-seen `(created_at, id)`, and also for deleted ids. Remove the
  in-memory pub/sub.
- Set `export const runtime = "nodejs"` and `export const maxDuration` on the
  route. Keep the heartbeat and the 10 minute max stream age.

### 3.2 Rate limiter (`lib/ratelimit.ts`)
- Per-instance counters do not limit anything across Vercel instances. Move
  to a DB table or Upstash.
- Add a per-email limit on login, verify and resend, not only per IP.
- `clientIp` trusts the first `x-forwarded-for` hop, which a client can set.
  Use the platform's trusted header (Vercel: `x-vercel-forwarded-for` or the
  last trusted hop) and document it.

---

## Phase 4: Auth hardening

- **Email squatting.** Registering someone else's email leaves an unverified
  account, and the real owner gets 409. Allow re-registering over an
  unverified account (replace the password hash, send a new code).
- **Enumeration and timing.**
  - Register returns 409 for a known email; verify and resend return 404 for
    an unknown one. Make responses uniform.
  - Login skips bcrypt when the user is missing. Always run a dummy compare.
- **OTP attempts.** `verifyOtp` reads then updates the counter, so parallel
  guesses can exceed 5. Use an atomic `attempts = attempts + 1 ... RETURNING`
  and compare after. Rate limit per email.
- **Refresh rotation.** Two tabs refreshing at once means one gets 401 and is
  logged out. Add a short grace window (about 10s) and revoke the whole token
  family when an old token is reused after the grace window.
- **Passwords.** bcrypt only uses the first 72 bytes, but the limit is 200.
  Cap at 72 bytes (or pre-hash). Use cost 12 or a native/`scrypt` hash;
  `bcryptjs` blocks the event loop.
- **Cookie.** Use a `__Host-` prefixed name with `Secure` in production.
- **Missing features:** password reset, change password, logout-all, delete
  account.
- **CSRF.** Add an `Origin` check on cookie-authenticated POST routes
  (`/api/auth/refresh`, `/api/auth/logout`).

---

## Phase 5: Trust model and runner safety

The runner executes an agent that runs shell commands on the owner's laptop.
Treat every claimed message as untrusted input.

- Today a group has only its owner as a member (no add-member endpoint). When
  invites arrive, any member's message would run on the owner's machine.
  Gate this now:
  - the runner claims only messages from groups the key's user **owns**;
  - add an author allowlist before any invite feature ships.
- `POST /api/groups/:id/session` and the `/sessions`, `/bind`, `/unbind`
  chat commands let any member list or bind sessions on the owner's machine.
  Make them owner-only, server side and in `fc/chatcommand.go`.
- Check which permission mode `opencode serve` runs in. Document
  `OPENCODE_DIR` as the sandbox boundary and what the agent can reach.
- `app/cli/page.tsx` POSTs the access token to `http://127.0.0.1:<port>` with
  a port taken from the URL and no user confirmation. Add a confirm click, or
  switch to a device-code / one-time-code flow.
- `fc/browser.go`: over https, Chrome Private Network Access may need
  `Access-Control-Allow-Private-Network: true`. Test against a real
  deployment.

---

## Phase 6: Limits and platform hardening

- Security headers in `next.config.ts` or middleware: CSP, HSTS,
  `X-Frame-Options` (or `frame-ancestors`), `Referrer-Policy`,
  `X-Content-Type-Options`.
- Quotas: max groups per user, max API keys per user, message POST rate limit
  per user, request body size cap.
- Pagination on `GET /api/groups/:id/messages` (it returns the full history).
  Update `app/chat/page.tsx` to load newest first and page back.
- `/api/health`: add a readiness check that runs `select 1`. Keep a cheap
  liveness route.
- Structured logging plus error tracking. Keep the rule: never log tokens,
  keys, OTP codes or the opencode server password.
- `fc` supports only `agent` mode, but the UI offers `llm` and the reply is
  an error. Either port the Ollama harness from `runner/index.js` into `fc/`,
  or hide the `llm` option. Replace the `h.(*OpenCode)` casts in
  `fc/commands.go`, which panic when a second harness exists.
- Dependencies: track the PostCSS advisories, or plan the Next 16 upgrade as
  its own step with a full test pass.

---

## Phase 7: Docs and cleanup

- Rewrite `README.md` and `BRIEF.md`. They still describe SQLite-only, a
  future Neon migration, access tokens in localStorage and the Node runner.
  They omit OTP, SSE, `fc`, message/group delete, and the session binding.
- `.env.example`: add `SMTP_*`, `VERIFY_RATE_LIMIT`, `VERIFY_RESEND_LIMIT`,
  `FARCHAT_URL`, `DATABASE_URL_POOLED`, `REQUIRE_EMAIL_VERIFICATION`.
  Remove `NEON_AUTH_BASE_URL` if unused (it is in `.env`, not referenced in
  code).
- Remove `APPLE.md` (22KB, unrelated skill text in the repo root).
- Delete `runner/` (Node) or mark it deprecated; `fc/` replaces it.
- Add `fc` Go tests, starting with the claim/reply loop against a fake HTTP
  server.
- Check the UI for `prefers-reduced-motion` support (animated background and
  mascot). Not reviewed yet.
- Write a short deploy runbook: env vars, migration step, Neon branch setup,
  SMTP setup, rollback. The owner deploys; the agent never touches Vercel or
  prod.

---

## Out of scope for the agent

- Deploying, or running anything against Vercel, Neon production, Netlify or
  Cloudflare.
- Adding a git remote or pushing.
- Touching any directory outside `~/Documents/wks/whatsapp-bridge/`.
