# Farchat

Chat with your agent from far. A small Next.js group-chat app. Users sign up in
the web UI, create groups, and chat. A runner on the owner's laptop
(authenticated with an API key) pulls pending messages and answers them with
`opencode serve` (agent mode) or `ollama serve` (llm mode), based on each
group's mode.

Replaces the old WhatsApp bridge. See `BRIEF.md` for the plan.

## Stack

- Next.js (App Router, TypeScript) at the repo root
- SQLite via Drizzle ORM (`data/app.db`, auto-created); the schema is
  written so a later move to Neon Postgres is a driver/column-type swap
- Auth: email + password (bcryptjs), short-lived JWT access token
  (~15 min) + rotating refresh token in an httpOnly cookie (jose)
- API keys: `wbk_…` prefix, sha256-hashed at rest, full key shown once,
  revocable, Bearer auth
- No UI framework; minimal CSS

## Setup

```sh
npm install
cp .env.example .env
# edit .env: set JWT_SECRET (command to generate one is in the file)
npm run dev
```

Then open http://127.0.0.1:3000, register, and create an API key at `/keys`.

## Scripts

| Command          | What it does                              |
| ---------------- | ----------------------------------------- |
| `npm run dev`    | dev server                                |
| `npm run build`  | production build                          |
| `npm start`      | run the production build                  |
| `npm test`       | route-handler tests (in-memory SQLite)    |
| `npm run runner` | start the runner (see below)              |

## API surface

All authenticated endpoints accept `Authorization: Bearer <jwt-or-wbk-key>`.

- `POST /api/auth/register` `{email, password}` → `{user, accessToken}` + refresh cookie
- `POST /api/auth/login` `{email, password}` → same
- `POST /api/auth/refresh` (refresh cookie) → new accessToken, cookie rotates
- `POST /api/auth/logout` (refresh cookie) → cookie cleared, token revoked
- `GET /api/groups` — list your groups
- `POST /api/groups` `{name, mode: "agent"|"llm"}` — create group (you are owner)
- `GET /api/groups/:id/messages` — message history (members only)
- `POST /api/groups/:id/messages` `{content}` — post a user message
- `GET /api/keys`, `POST /api/keys` `{name?}`, `DELETE /api/keys/:id` — JWT only
- `GET /api/runner/claim[?group=<id>]` — API key only. Returns the oldest
  unanswered user message (or `{message: null}`) and leases it for 2 minutes;
  a leased message is not handed out again until the lease expires
- `POST /api/runner/reply` `{messageId, content}` — API key only. Posts the
  assistant reply and marks the user message answered
- `GET /api/health`

## Runner

The runner lives in `runner/` and only ever runs on the owner's laptop.

```sh
APP_URL=http://127.0.0.1:3000 \
BRIDGE_API_KEY=wbk_… \
npm run runner
```

Optional env: `OPENCODE_BIN` (default `~/.opencode/bin/opencode`),
`OPENCODE_DIR`, `OLLAMA_URL` (default `http://127.0.0.1:11434`),
`OLLAMA_MODEL` (default: first installed model), `POLL_MS` (default 3000).

- **agent mode**: spawns `opencode serve` on a free 127.0.0.1 port, reads the
  basic-auth password from its stdout (never logged), creates one session per
  group, prompts it with each claimed message and waits for the execution to
  finish (SSE events, message-API fallback).
- **llm mode**: calls the local `ollama serve` `/api/chat` with the group's
  last 20 messages, non-streaming. If ollama is not installed or not running,
  the runner posts a clear error message into the group and logs the reason.

The runner never writes outside its working directory and never prints the
API key or the opencode server password.

## Tests

`npm test` calls the route handlers directly with standard `Request` objects
against an in-memory SQLite database — no dev server needed. Covers the auth
flow (register, login, refresh rotation, logout), API-key auth (wrong key is
401, revocation works, keys cannot manage keys), groups and messages, and
the runner claim/reply lease behavior.

## Deploy notes

- Planned host: Vercel (owner deploys; this repo has no remote and nothing
  here ever touches Vercel or any production environment).
- **SQLite does not persist on Vercel.** Deploying requires the Neon Postgres
  migration first: swap the Drizzle driver to `drizzle-orm/node-postgres`,
  port the column types in `lib/schema.ts` and the DDL in `lib/db.ts`, and
  set a Postgres `DATABASE_URL`. The table layout itself carries over.
- Set `JWT_SECRET` in the host's environment (32+ random bytes).

## Notes

- Refresh tokens rotate on every refresh; a replayed cookie is rejected.
- Access tokens live in `localStorage` on the client; the web UI refreshes
  them transparently via the httpOnly cookie.
- The SQLite file lives in git-ignored `data/`.
