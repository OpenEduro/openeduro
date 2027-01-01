#!/usr/bin/env bash
# Full check suite, the same steps CI runs. Locally, run it through the machine-wide lock:
#   /Volumes/Lexar/locks/run-local.sh
# Set in the environment (`.env` is not read here) to use another server or other e2e databases:
#   POSTGRES_PORT        the port of the database container, for all tests (default 5432)
#   E2E_DATABASE_SERVER  host:port of both e2e databases (default localhost:$POSTGRES_PORT)
#   E2E_DATABASE_NAME    the main e2e database, ending in `_e2e` (default openeduro_e2e); the empty installation's
#                        database is this name with `_fresh` added, and is dropped on every run
set -euo pipefail
cd "$(dirname "$0")/../.."

step() { printf '\n==> %s\n' "$*"; }

E2E_DATABASE_SERVER="${E2E_DATABASE_SERVER:-localhost:${POSTGRES_PORT:-5432}}"
E2E_DATABASE_NAME="${E2E_DATABASE_NAME:-openeduro_e2e}"
# The run seeds one database and drops the other: a typo must never reach development data.
if [[ ! "$E2E_DATABASE_NAME" =~ ^[a-z0-9_]+_e2e$ ]]; then
  echo "E2E_DATABASE_NAME must be lowercase letters, digits and _, ending in _e2e; got: $E2E_DATABASE_NAME" >&2
  exit 1
fi
export DATABASE_URL_TEST="${DATABASE_URL_TEST:-postgres://openeduro:openeduro@localhost:${POSTGRES_PORT:-5432}/openeduro_test}"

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

step "Database and storage"
if [[ -z "${CI:-}" ]]; then
  docker compose up -d --wait
else
  # CI runs Postgres and Mailpit as job services; SeaweedFS needs its command, which job services cannot set.
  docker compose up -d --wait s3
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

step "E2E environment"
# A dedicated database for e2e: its own migrations, never the development data.
APP_PASSWORD="${DATABASE_APP_PASSWORD_TEST:-openeduro_app}"
export DATABASE_ADMIN_URL="postgres://openeduro:openeduro@${E2E_DATABASE_SERVER}/${E2E_DATABASE_NAME}"
export DATABASE_URL="postgres://openeduro_app:${APP_PASSWORD}@${E2E_DATABASE_SERVER}/${E2E_DATABASE_NAME}"
export BETTER_AUTH_URL="http://localhost:${E2E_PORT:-3100}"
# Student areas at <address>.localhost:<port> (ADR 0028), e.g. akademia-anny.localhost:3100; Chromium resolves
# *.localhost to this machine itself. The fresh installation gets its own port in apps/web/playwright.config.ts.
export PLATFORM_DOMAIN="localhost:${E2E_PORT:-3100}"
# `next start` runs in production mode, so e2e must pass the production checks of ADR 0009.
export BETTER_AUTH_SECRET="$(node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64'))")"
export EMAIL_FROM="OpenEduro E2E <e2e@localhost>"
export SMTP_URL="smtp://localhost:${MAILPIT_SMTP_PORT:-1025}"
export MAILPIT_URL="http://localhost:${MAILPIT_UI_PORT:-8025}"
# Requests reach Next.js from this machine; trust the local hop so tests can set their client IP.
export TRUSTED_PROXIES="127.0.0.1,::1"
# The component reference page (/dev/ui) is only served for tests.
export ENABLE_UI_SHOWCASE=1
# The e2e database is reused between runs and keeps provider keys sealed with this key, so it stays the same: a
# key derived from a fixed text, for this test database only.
export ENCRYPTION_KEY="$(node -e "process.stdout.write(require('node:crypto').createHash('sha256').update('openeduro-e2e-database').digest('base64'))")"
# Bunny Stream's API is the e2e stub (apps/web/e2e/stubs/bunny.ts), started by Playwright.
export BUNNY_STREAM_API_URL="http://localhost:${E2E_BUNNY_PORT:-3102}"
# Stripe's API is the e2e stub (apps/web/e2e/stubs/stripe.ts), started by Playwright: a Connect platform with fake
# test keys, never real ones. The stub signs its webhooks with the same secret.
export STRIPE_API_URL="http://localhost:${E2E_STRIPE_PORT:-3103}"
export STRIPE_SECRET_KEY="sk_test_e2e"
export STRIPE_PUBLISHABLE_KEY="pk_test_e2e"
export STRIPE_WEBHOOK_SECRET="whsec_e2e"
# The invoicing services' APIs are the e2e stubs (apps/web/e2e/stubs/invoicing.ts), started by Playwright (ADR 0033).
export FAKTUROWNIA_API_URL="http://localhost:${E2E_FAKTUROWNIA_PORT:-3104}"
export INFAKT_API_URL="http://localhost:${E2E_INFAKT_PORT:-3105}"
export WFIRMA_API_URL="http://localhost:${E2E_WFIRMA_PORT:-3106}"
# One stub answers for both mailing services (apps/web/e2e/stubs/mailing.ts, ADR 0049).
export MAILERLITE_API_URL="http://localhost:${E2E_MAILING_PORT:-3107}"
export ACTIVECAMPAIGN_API_URL="http://localhost:${E2E_MAILING_PORT:-3107}"
# One stub answers for Google and Zoom (apps/web/e2e/stubs/calendars.ts, ADR 0059), with the fake's own test keys.
export GOOGLE_CALENDAR_CLIENT_ID="google-test-client"
export GOOGLE_CALENDAR_CLIENT_SECRET="google-test-secret"
export GOOGLE_CALENDAR_API_URL="http://localhost:${E2E_CALENDARS_PORT:-3108}"
export ZOOM_API_URL="http://localhost:${E2E_CALENDARS_PORT:-3108}"
# Uploads go to their own bucket: CORS is per bucket, and the development bucket allows the dev server's address.
export S3_ENDPOINT="http://localhost:${S3_PORT:-8333}"
export S3_REGION="us-east-1"
export S3_BUCKET="openeduro-e2e"
export S3_ACCESS_KEY_ID="openeduro"
export S3_SECRET_ACCESS_KEY="openeduro-dev-secret"
export S3_FORCE_PATH_STYLE="true"
export S3_CORS_ORIGINS="http://localhost:${E2E_FRESH_PORT:-3101}"
pnpm db:migrate
pnpm db:seed
pnpm storage:setup
# A second, empty installation for e2e/fresh-install: the database above already has a platform, and the
# open-source app allows one per installation (ADR 0014). Dropped and migrated again on every run, never seeded.
FRESH_ADMIN_URL="postgres://openeduro:openeduro@${E2E_DATABASE_SERVER}/${E2E_DATABASE_NAME}_fresh"
export E2E_FRESH_DATABASE_URL="postgres://openeduro_app:${APP_PASSWORD}@${E2E_DATABASE_SERVER}/${E2E_DATABASE_NAME}_fresh"
pnpm --filter @openeduro/app e2e:reset-fresh "$FRESH_ADMIN_URL"
DATABASE_ADMIN_URL="$FRESH_ADMIN_URL" DATABASE_URL="$E2E_FRESH_DATABASE_URL" pnpm db:migrate

step "E2E"
pnpm test:e2e

printf '\nlocal.sh: all checks passed\n'
