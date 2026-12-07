#!/bin/zsh
set -e
cd "$(dirname "$0")"

# The project ships with a portable Node.js in .tools so it runs on machines
# without Node installed. A system Node (20+) is used when available.
if command -v node >/dev/null 2>&1; then
  NODE_VERSION=$(node -v | sed 's/^v//' | cut -d. -f1)
  if [ "$NODE_VERSION" -lt 20 ]; then
    if [ -x "$PWD/.tools/node/bin/node" ]; then
      export PATH="$PWD/.tools/node/bin:$PATH"
    else
      echo "Node.js 20 or newer is required. Please install it from https://nodejs.org"
      read -r "?Press Enter to close..."
      exit 1
    fi
  fi
elif [ -x "$PWD/.tools/node/bin/node" ]; then
  export PATH="$PWD/.tools/node/bin:$PATH"
else
  echo "Node.js 20 or newer is required. Please install it from https://nodejs.org"
  read -r "?Press Enter to close..."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies (one time only)..."
  npm install
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"

(sleep 3 && open "http://127.0.0.1:5180") &

echo "Starting Expense Tracker..."
echo "Web:  http://127.0.0.1:5180"
echo "API:  http://127.0.0.1:4000"
if [ -n "$LAN_IP" ]; then
  echo "Phone (same Wi-Fi): http://$LAN_IP:5180"
fi
echo "If your phone cannot open the phone link, allow Node.js in"
echo "System Settings → Network → Firewall."
echo "Press Ctrl+C to stop."
npm run dev:lan
