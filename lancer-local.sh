#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 20 ou plus récent est requis."
  echo "Fedora : sudo dnf install nodejs npm"
  echo "Ubuntu/Debian : sudo apt install nodejs npm"
  exit 1
fi

if ! node -e 'const [M,m]=process.versions.node.split(".").map(Number); process.exit(M>20 || (M===20 && m>=19) ? 0 : 1)'; then
  echo "Node.js 20.19 ou plus récent est requis. Version actuelle : $(node -v)"
  exit 1
fi

if [ ! -d node_modules ]; then
  npm install --no-audit --no-fund
fi

(
  sleep 2
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open http://127.0.0.1:5173 >/dev/null 2>&1 || true
  fi
) &

npm run dev
