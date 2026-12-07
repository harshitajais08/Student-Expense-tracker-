#!/bin/zsh
set -e
cd "$(dirname "$0")"

# Use the bundled Node.js when a system Node.js is not available.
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

echo "Building the app..."
npm run build

echo ""
echo "Starting a public link for your phone..."
echo "Look for the https://....trycloudflare.com link below and open it"
echo "on your phone using mobile data. Keep this window open."
echo "Press Ctrl+C to stop the public link."
echo ""
npm run start:public
