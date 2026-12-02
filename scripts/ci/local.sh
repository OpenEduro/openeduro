#!/usr/bin/env bash
# Full check suite, the same steps CI runs. Locally, run it through the machine-wide lock:
#   /Volumes/Lexar/locks/run-local.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

step() { printf '\n==> %s\n' "$*"; }

step "Private material guard"
bash scripts/ci/check-private.sh

step "Install"
pnpm install --frozen-lockfile

step "Dependency licenses"
node scripts/ci/check-licenses.mjs

step "Format"
pnpm format:check

step "Lint"
pnpm lint

step "Typecheck"
pnpm typecheck

step "Database"
if [[ -z "${CI:-}" ]]; then
  docker compose up -d --wait
fi

step "Unit and integration tests"
pnpm test

step "Build"
pnpm build

step "Playwright browser"
if [[ -n "${CI:-}" ]]; then
  pnpm --filter @openeduro/web exec playwright install --with-deps chromium
else
  pnpm --filter @openeduro/web exec playwright install chromium
fi

step "E2E"
pnpm test:e2e

printf '\nlocal.sh: all checks passed\n'
