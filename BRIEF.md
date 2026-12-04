# Group chat app for OpenCode/Ollama: brief

Read `AGENTS.md` first. Its rules come before this brief.

## Goal (plan changed 2026-12-04, replaces the WhatsApp bridge plan)

A public Next.js group-chat app. Users sign up and log in through the web UI, get an
API key, and use the API to create groups and chat. A small runner on the laptop
(authenticated with an API key) pulls pending chat messages, runs them through
`opencode serve` (agent mode) or `ollama serve` (plain LLM mode), and posts replies
back. The old WhatsApp bridge code is deleted.

## Architecture

- Next.js (App Router, TypeScript) in the repo root. Old `src/`, `web/`, `test/`
  bridge files are removed.
- Auth: email + password (bcrypt). JWT access token (short lived) + refresh token
  (rotating, httpOnly cookie). Sessions via the tokens.
- API keys: created/listed/revoked in the web UI. Stored hashed (sha256) with a
  visible prefix like `wbk_abc123...`. Bearer auth for programmatic API access.
- Groups: users create groups, are members, post messages. Group-scoped message
  history.
- Chat model per group: `agent` (opencode) or `llm` (ollama). The runner decides
  which backend to use based on the group's mode.
- Database: SQLite via Drizzle ORM now; the same Drizzle schema migrates to Neon
  Postgres later. Note: SQLite does not persist on Vercel — deployment needs the
  Neon migration first.
- Host plan: Vercel (owner deploys; agent never touches Vercel prod).

## API surface (Bearer api-key or JWT)

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`
- `GET/POST /api/groups`, `GET /api/groups/:id/messages`, `POST /api/groups/:id/messages`
- `GET/POST/DELETE /api/keys` (JWT only for key management)
- Runner endpoints (api-key auth):
  - `GET /api/runner/claim?group=...` — long-poll or simple poll of unanswered
    human messages in the user's groups
  - `POST /api/runner/reply` — post the model/agent answer to a message
- `GET /api/health`

## Web UI pages

- `/` landing → redirect to `/login` or `/chat`
- `/login`, `/register`
- `/chat` — group list, create group, message thread, send box; polls for new messages
- `/keys` — create/list/revoke API keys
- Minimal clean styling, no UI framework dependency needed

## Runner

- `runner/` folder: small Node script (`runner/index.js`) that uses an API key,
  claims pending messages, and answers them:
  - agent mode: HTTP call to local `opencode serve` (discover the API the same way
    the old bridge did: `~/.opencode/bin/opencode serve --help`, endpoints under
    `/api/...` with basic auth)
  - llm mode: HTTP call to local `ollama serve` (`/api/chat` or `/api/generate`)
- The runner only ever runs on the owner's laptop. It never writes outside its own
  working directory.

## Build steps

1. Remove old bridge code. Keep `AGENTS.md`, `.gitignore`, this file.
2. Scaffold Next.js app (TypeScript, App Router). No remote, no push.
3. Drizzle schema: users, refresh_tokens, api_keys, groups, group_members, messages.
4. Auth (register/login/refresh/logout, bcrypt, JWT).
5. API keys (hash, prefix, revoke).
6. Groups + messages API.
7. Runner endpoints + runner script.
8. Web UI pages.
9. Tests for auth flow, api-key auth, groups/messages, runner claim/reply.
10. `README.md`: setup, dev run, runner usage, deploy notes (Vercel needs Neon).

## Do not

- Do not add a git remote or push anywhere.
- Do not store secrets in git (`.env` stays ignored).
- Do not print tokens or API keys in logs.
- Work only on `whatsapp-development`.

## Acceptance checks

1. Register + login works; refresh token rotates; logout invalidates.
2. API key auth works for programmatic calls; wrong key gets 401.
3. Group create + message post via API works.
4. Runner claims a message and its reply appears in the group.
5. Web UI: login, chat in a group, manage keys.
6. `npm test` green, `git status` clean, `git remote -v` empty.
