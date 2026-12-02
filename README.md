# WhatsApp → OpenCode bridge

Talk to OpenCode from WhatsApp while away from the laptop. A small Node server
links to WhatsApp as a linked device on your number (Baileys), forwards your
messages to an OpenCode session over the local `opencode serve` HTTP API, and
sends the answers back. A web UI on `127.0.0.1` shows status, QR and bindings.

See `BRIEF.md` for the original plan. Rules in `AGENTS.md` apply.

## Requirements

- Node.js ≥ 20
- OpenCode v2.1.x at `~/.opencode/bin/opencode`
- Linux with `systemd-inhibit` (optional, for sleep inhibition)

## Setup

```sh
cp .env.example .env
# edit .env: set OWNER_NUMBER (your number, digits only with country code)
npm install
```

`OWNER_NUMBER` is required. The server exits with a clear error when it is
missing or when `.env` does not exist. The bridge answers **only** this
number and silently drops every other sender, including all group messages.

Other settings in `.env`:

| Variable       | Default                                          | Meaning                                   |
| -------------- | ------------------------------------------------ | ----------------------------------------- |
| `WEB_PORT`     | `3777`                                           | Web UI port (127.0.0.1 only)              |
| `OPENCODE_DIR` | `~/Desktop/workspace/dev2-verify-2026`           | Directory the OpenCode session works in   |
| `OPENCODE_BIN` | `~/.opencode/bin/opencode`                       | Path to the opencode binary               |
| `WA_MOCK`      | `0`                                              | `1` = mock WhatsApp layer, no real login  |
| `LOG_LEVEL`    | `info`                                           | pino log level                            |

## Start

```sh
./start.sh
```

`start.sh` wraps `npm start` in `systemd-inhibit --what=idle:sleep`, so the
laptop will not idle-sleep while the bridge runs. Stopping the bridge
(Ctrl-C) releases the inhibitor.

Then open <http://127.0.0.1:3777>:

1. The WhatsApp QR code appears in the web UI and in the terminal.
2. Scan it on your phone: WhatsApp → Settings → Linked devices → Link a device.
3. The state shows *connected*. Login state is kept in `auth/` (git-ignored),
   so a restart reconnects without a new scan. If WhatsApp logs the device
   out, delete `auth/` and scan again.
4. Bind a session (see `/new` below) and send messages from your phone.

The bridge starts `opencode serve` itself on `127.0.0.1` and a free port if
none is running, using the API password printed by `opencode serve`. The
password stays in memory and is never logged.

### Keep the laptop awake

`start.sh` only inhibits idle-sleep and system sleep triggered by idleness.
Closing the lid usually suspends regardless. To ignore the lid switch on
most Linux systems, set in `/etc/systemd/logind.conf`:

```ini
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
```

then `sudo systemctl restart systemd-logind`. This is a system-wide change:
make it only if you want it, the bridge never changes system settings itself.

## WhatsApp commands

Messages starting with `/` are commands. Everything else goes to the bound
OpenCode session as a prompt.

| Command                        | Effect                                              |
| ------------------------------ | --------------------------------------------------- |
| `/help`                        | List commands                                       |
| `/status`                      | Bridge, WhatsApp and session status                 |
| `/sessions`                    | List recent sessions, newest first, numbered        |
| `/bind <number or session id>` | Bind this chat to a session                         |
| `/new [title]`                 | Create a session and bind it                        |
| `/unbind`                      | Remove the binding                                  |
| `/model`                       | Show the model of the bound session                 |
| `/model <provider/model>`      | Switch the model, e.g. `/model ibm/claude-sonnet-5-5` |
| `/models`                      | List available models                               |
| `/stop`                        | Abort the running prompt                            |

While a prompt runs, the chat shows *typing…*, and after 60 seconds a short
"still working" note. Answers longer than ~3500 characters arrive in chunks.

### Permissions

When OpenCode wants to run something that needs permission, the question
reaches WhatsApp:

> 🔐 OpenCode permission request — reply `yes` to allow once, `no` to deny.

Nothing is ever auto-approved. No answer within 10 minutes counts as `no`.

## Stop

Ctrl-C in the terminal running `./start.sh`. The bridge aborts running
prompts, denies pending permission requests, closes the web UI and stops the
`opencode serve` process it spawned.

## Web UI

<http://127.0.0.1:3777> — bound to loopback only, no login. Shows connection
status and QR, the session list with bind/unbind, a model picker, the owner
allow-list, the last 200 messages, and a stop button.

## State and files

- `data/state.json` — chat → session bindings and the message log
- `auth/` — WhatsApp login credentials (never commit)
- `.env` — configuration incl. `OWNER_NUMBER` (never commit)

## Development

```sh
npm test
```

The suite covers the owner filter, commands, chunking, state persistence, the
web UI, and two integration tests that spawn a real `opencode serve` on a
free loopback port (set `RUN_INTEGRATION=0` to skip them). `WA_MOCK=1` runs
the bridge with a mock WhatsApp layer for trying things without a login.
