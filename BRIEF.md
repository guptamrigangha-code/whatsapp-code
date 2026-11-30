# WhatsApp to OpenCode bridge: brief

Read `AGENTS.md` first. Its rules come before this brief.

## Goal

The owner leaves the laptop on and chats with OpenCode from WhatsApp. A small Node server links to WhatsApp as a
linked device on the owner's number (Baileys library), receives messages, forwards them to an OpenCode session,
and sends the reply back. A small web UI on localhost shows the status and controls the bindings.

## Facts about this machine (checked already)

- OpenCode `v2.1.4` at `~/.opencode/bin/opencode`. `opencode serve` starts the API and web server
  (flags: `--hostname`, `--port`, `--cors`). Run `opencode serve --help` and read the API (or ask the skill
  named `opencode`) to find how to list sessions, create a session, send a prompt and pick a model.
- Node `v24.22.2`. Internet works. Docs folder `~/Documents/wks` exists, and this folder is inside it.
- OpenCode config: `~/.config/opencode/opencode.jsonc`. Do not edit it.
- Default model: the one OpenCode uses now. Let the owner change it per session.

## Inputs from the owner

- `OWNER_NUMBER`: digits only with country code, for example `919876543210`. Put it in `.env`.
  If it is missing, ask the owner before you start.
- Project folder an OpenCode session works in: default `~/Desktop/workspace/dev2-verify-2026`.
  This is the OpenCode session's working directory only. The bridge must not write there.

## Build

1. Node server (TypeScript or plain ESM), `package.json`, `.env.example`, `.gitignore` (ignore `.env`,
   `auth/`, `node_modules/`, logs).
2. WhatsApp link with Baileys. Show the QR in the web UI and in the terminal. Keep the login in `auth/`
   so a restart reconnects without a new scan. Reconnect on drop with backoff.
3. Owner-only filter: ignore every sender except `OWNER_NUMBER`. Also support the "Message yourself" chat.
4. OpenCode client: call the local `opencode serve` HTTP API. Start `opencode serve` itself if it is not running,
   on `127.0.0.1` and a free port.
5. Binding: one WhatsApp chat is bound to one OpenCode session id. Keep the binding in `data/state.json`.
   A plain message goes to the bound session as a prompt. Send the final answer back, split into chunks of
   about 3500 characters. Send "typing..." while it works. Send a short note if it takes more than 60 seconds.
6. WhatsApp commands (start with `/`):
   - `/help`, `/status`
   - `/sessions` (list recent sessions with a number), `/bind <number or id>`, `/new [title]`, `/unbind`
   - `/model` (show), `/model <provider/model>` (set for the bound session), `/models` (list)
   - `/stop` (abort the running prompt)
   - `/dir <path>` is not needed. Keep the working directory fixed per session.
7. Permissions: if OpenCode asks for permission, send the question to WhatsApp and wait for `yes` or `no`.
   Never auto-approve. Time out as `no` after 10 minutes.
8. Web UI on `127.0.0.1:<port>` (default 3777): connection status and QR, session list with bind and unbind,
   model picker, owner allow-list view, live message log (last 200), and a "stop" button. Plain HTML and a
   little JS is fine. No login needed because it is bound to localhost only.
9. Keep the laptop awake while the bridge runs: `systemd-inhibit` in the start script, and document how to
   ignore the lid switch. Do not change system settings yourself without telling the owner.
10. `README.md`: how to start, how to scan the QR, the commands, how to stop.

## Acceptance checks (run them, report results)

1. A message from a non-owner number is dropped and never answered.
2. `/sessions`, `/bind`, `/new`, `/model`, `/stop` work and survive a restart of the bridge.
3. A normal message gets an answer from the bound OpenCode session.
4. A permission request reaches WhatsApp and `no` denies it.
5. The web UI shows the QR before login and the connected state after.
6. `git status` is clean, all work is committed on `whatsapp-development`, and `git remote -v` prints nothing.

## Do not

- Do not add a git remote or push anywhere.
- Do not store the auth folder, `.env` or any token in git.
- Do not expose any port on a non-loopback address.
