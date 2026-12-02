#!/usr/bin/env bash
# Start the WhatsApp → OpenCode bridge, keeping the laptop awake.
#
# systemd-inhibit stops idle-sleep while the bridge runs. The lid switch is a
# separate setting: see README.md ("Keep the laptop awake") before changing it.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ]; then
  echo "whatsapp-bridge: .env not found." >&2
  echo "Copy .env.example to .env and set OWNER_NUMBER first." >&2
  exit 1
fi

if command -v systemd-inhibit >/dev/null 2>&1; then
  exec systemd-inhibit --what=idle:sleep --who="whatsapp-bridge" \
    --why="WhatsApp to OpenCode bridge must stay reachable" npm start
else
  echo "warning: systemd-inhibit not found, running without sleep inhibition" >&2
  exec npm start
fi
