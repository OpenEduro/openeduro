#!/usr/bin/env bash
# `pnpm test:stripe`: the purchase and refund path against Stripe itself, in test mode (ADR 0045). Run by hand, never by
# local.sh or CI: it needs an account's test keys, the internet and the Stripe CLI. The keys come from the git-ignored
# `.env.stripe-test` in the repository's root:
#   STRIPE_TEST_SECRET_KEY=sk_test_…
#   STRIPE_TEST_PUBLISHABLE_KEY=pk_test_…
# Set in the environment to use other services: POSTGRES_PORT, STRIPE_TEST_PORT (the app's port, default 3500).
set -euo pipefail
cd "$(dirname "$0")/../.."

fail() { printf 'test:stripe: %s\n' "$*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

KEYS_FILE=.env.stripe-test
[[ -f "$KEYS_FILE" ]] || fail "put STRIPE_TEST_SECRET_KEY and STRIPE_TEST_PUBLISHABLE_KEY into $KEYS_FILE (see docs/test-cases/3-beta-readiness.md)"
# Read, not sourced: the file is data.
key() { sed -n "s/^$1=//p" "$KEYS_FILE" | tail -n 1 | tr -d "\"' \r"; }
STRIPE_TEST_SECRET_KEY="$(key STRIPE_TEST_SECRET_KEY)"
STRIPE_TEST_PUBLISHABLE_KEY="$(key STRIPE_TEST_PUBLISHABLE_KEY)"
# Only test keys: a live key would charge and refund real money. The key itself is never printed.
[[ "$STRIPE_TEST_SECRET_KEY" =~ ^sk_test_[A-Za-z0-9_]+$ ]] || fail "STRIPE_TEST_SECRET_KEY must start with sk_test_; live keys are refused"
[[ "$STRIPE_TEST_PUBLISHABLE_KEY" =~ ^pk_test_[A-Za-z0-9_]+$ ]] || fail "STRIPE_TEST_PUBLISHABLE_KEY must start with pk_test_; live keys are refused"
export STRIPE_TEST_SECRET_KEY STRIPE_TEST_PUBLISHABLE_KEY
command -v stripe >/dev/null || fail "install the Stripe CLI: https://docs.stripe.com/stripe-cli"

PORT="${STRIPE_TEST_PORT:-3500}"
export STRIPE_TEST_PORT="$PORT"
SERVER="localhost:${POSTGRES_PORT:-5432}"
# The suffix is what reset-e2e-fresh.ts agrees to drop.
DATABASE=openeduro_stripe_e2e_fresh
APP_PASSWORD="${DATABASE_APP_PASSWORD_TEST:-openeduro_app}"
export DATABASE_ADMIN_URL="postgres://openeduro:openeduro@${SERVER}/${DATABASE}"
export DATABASE_URL="postgres://openeduro_app:${APP_PASSWORD}@${SERVER}/${DATABASE}"
export BETTER_AUTH_URL="http://localhost:${PORT}"
export PLATFORM_DOMAIN="localhost:${PORT}"
export BETTER_AUTH_SECRET="$(node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64'))")"
export ENCRYPTION_KEY="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))")"
export EMAIL_FROM="OpenEduro Stripe test <e2e@localhost>"
export SMTP_URL="smtp://localhost:${MAILPIT_SMTP_PORT:-1025}"
export MAILPIT_URL="http://localhost:${MAILPIT_UI_PORT:-8025}"
export TRUSTED_PROXIES="127.0.0.1,::1"
export S3_ENDPOINT="http://localhost:${S3_PORT:-8333}"
export S3_REGION="us-east-1"
export S3_BUCKET="openeduro-e2e"
export S3_ACCESS_KEY_ID="openeduro"
export S3_SECRET_ACCESS_KEY="openeduro-dev-secret"
export S3_FORCE_PATH_STYLE="true"
# Empty, not unset, so a local `.env` does not fill them in: no Connect platform (the platform's own keys are typed in
# the panel) and no stub.
export STRIPE_SECRET_KEY="" STRIPE_PUBLISHABLE_KEY="" STRIPE_WEBHOOK_SECRET="" STRIPE_API_URL=""

step "Database"
pnpm --filter @openeduro/app e2e:reset-fresh "$DATABASE_ADMIN_URL"
pnpm db:migrate
pnpm db:seed

step "Build"
pnpm build

step "Stripe test mode"
pnpm --filter @openeduro/web exec playwright test --config playwright.stripe.config.ts "$@"
