#!/usr/bin/env bash
# One-command local setup for macOS / Linux.
# Usage:  bash scripts/setup.sh
set -euo pipefail

cd "$(dirname "$0")/.."

step() { printf "\n\033[1;32m▸ %s\033[0m\n" "$1"; }
warn() { printf "\033[1;33m! %s\033[0m\n" "$1"; }
fail() { printf "\033[1;31m✖ %s\033[0m\n" "$1"; exit 1; }

step "Checking Node.js"
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install Node 22 LTS from https://nodejs.org then re-run."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJOR" -lt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -lt 9 ]; }; then
  fail "Node $(node -v) is too old. Install Node 22 LTS (needs >= 20.9)."
fi
echo "Node $(node -v) · npm $(npm -v)"

step "Installing dependencies"
npm install

step "Preparing .env"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
else
  echo ".env already exists — leaving it untouched"
fi

DB_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- || true)"
if [ -z "${DB_URL}" ] || [ "${DB_URL}" = "postgresql://postgres:postgres@127.0.0.1:5432/mail_checker" ]; then
  warn "DATABASE_URL in .env still points at the default local database."
  echo "  1) Install PostgreSQL (brew install postgresql@16 / apt install postgresql) or create a free Neon DB."
  echo "  2) Create the database:  createdb mail_checker"
  echo "  3) Edit .env so DATABASE_URL matches your user/password."
  echo "  Then re-run:  bash scripts/setup.sh"
  exit 0
fi

step "Creating tables (drizzle-kit push)"
npx drizzle-kit push

step "Setup complete"
cat <<'EOT'
Start the tool by typing exactly this (nothing after it):

    npm run dev

Do NOT add an arrow or a URL to the command. `npm run dev -> http://localhost:3000`
makes Next.js look for a folder named "->" and fail.

Then open this address in your browser:

    http://localhost:3000

Healthcheck (should show {"ok":true}):

    http://localhost:3000/api/health

Leave the server running; press Ctrl+C in that window to stop it.
Production mode instead:  npm run build  then  npm run start
EOT
