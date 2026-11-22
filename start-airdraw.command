#!/bin/bash
# Double-click this file to launch AirDraw.
set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/airdraw" || exit 1
PORT=8765
NODE="$ROOT/.tools/node/bin/node"

# If a previous session is already serving the app, just reopen it.
if command -v curl >/dev/null 2>&1 && curl -fsS "http://127.0.0.1:$PORT" >/dev/null 2>&1; then
  open "http://127.0.0.1:$PORT"
  echo "AirDraw is already running at http://127.0.0.1:$PORT"
  exit 0
fi

if command -v python3 >/dev/null 2>&1; then
  python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1 &
elif command -v node >/dev/null 2>&1; then
  node serve.js "$PORT" >/dev/null 2>&1 &
elif [ -x "$NODE" ]; then
  "$NODE" serve.js "$PORT" >/dev/null 2>&1 &
else
  echo "Need Python 3 or Node.js to serve the app locally."
  read -r -p "Press Enter to close..."
  exit 1
fi

SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
sleep 1
open "http://127.0.0.1:$PORT"
echo "AirDraw is running at http://127.0.0.1:$PORT"
echo "Close this window (or press Ctrl+C) to stop the app."
wait $SERVER_PID
