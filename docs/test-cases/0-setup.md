# Test cases — Phase 0: Setup

Manual checks for the Phase 0 items in `docs/PLAN.md`. Mockup: none (tooling only).

## TC-0-01 — withdrawn

Checked that the ECC rules load in Claude Code. ECC was removed on 2026-12-23.

## TC-0-02 — Fresh clone runs locally

**Preconditions:** Node 24 (`.nvmrc`), pnpm 12 (`corepack enable` or a global install), Docker running. Ports 3000 and 5432 free (or `POSTGRES_PORT` set in `.env`).

**Steps:**

1. Clone the repository and run `pnpm install`.
2. Run `pnpm dev`.
3. Open `http://localhost:3000`.
4. Open `http://localhost:3000/api/health`.
5. Stop `pnpm dev` and run `docker compose down`.

**Expected result:**

- `pnpm dev` starts a healthy `postgres` container (project `openeduro-dev`) and the Next.js dev server.
- The page title and the only heading read "OpenEduro".
- The health endpoint returns `{"status":"ok"}`.
- `docker compose down` removes the container and keeps the `openeduro-dev_pgdata` volume.

## TC-0-03 — Lint blocks forbidden imports

**Preconditions:** dependencies installed.

**Steps:**

1. Create `modules/sample/index.ts` with `import { headers } from 'next/headers'; export const h = headers;`.
2. Run `pnpm lint`.
3. Replace the import with `import { x } from '@openeduro/ee-sso';` and run `pnpm lint` again.
4. Delete `modules/sample/`.

**Expected result:**

- Step 2 fails with "Modules must not import Next.js".
- Step 3 fails with "must not import commercial or hosted-edition code".

## TC-0-04 — Private material cannot be committed

**Preconditions:** a clean working tree.

**Steps:**

1. Create `ee/planted.ts` and `docs/decisions.md` with any content.
2. Run `git status`.
3. Run `git add -f ee/planted.ts` and then `bash scripts/ci/check-private.sh`.
4. Run `git rm --cached ee/planted.ts` and delete both files.

**Expected result:**

- Step 2 does not list either file (`.gitignore`).
- Step 3 exits with an error and lists `ee/planted.ts`.

## TC-0-05 — Full local suite and CI are green

**Preconditions:** Docker running; no other `local.sh` run on the machine.

**Steps:**

1. From the repository root run `/Volumes/Lexar/locks/run-local.sh > /tmp/local.log 2>&1` (or `bash scripts/ci/local.sh` outside the maintainer's machine).
2. Open the pull request on GitHub and wait for the `CI / check` job.

**Expected result:**

- The log ends with `local.sh: all checks passed`; every step ran (private material guard, install, format, lint, typecheck, unit tests, build, Playwright browser, e2e).
- The CI job is green and runs the same script.

## TC-0-06 — License check blocks copyleft dependencies

**Preconditions:** dependencies installed.

**Steps:**

1. Run `node scripts/ci/check-licenses.mjs`.
2. Add a GPL-licensed production dependency to a package, e.g. `pnpm --filter @openeduro/worker add gpl-licensed-package` (any package whose license is GPL-3.0).
3. Run `node scripts/ci/check-licenses.mjs` again.
4. Remove the dependency (`pnpm --filter @openeduro/worker remove <package>`).

**Expected result:**

- Step 1 prints "All N production dependency licenses are allowed."
- Step 3 exits with an error that names the package and its license and points to `packages/config/licenses.js`.
- On Linux (CI), step 1 passes too: `combine-errors`, which declares no license there, is an approved exception.

## TC-0-07 — License files are in place

**Steps:**

1. Open `LICENSE`, `CONTRIBUTING.md` and every `package.json`.

**Expected result:**

- `LICENSE` is the unmodified GNU AGPL-3.0 text (identical to https://www.gnu.org/licenses/agpl-3.0.txt).
- `CONTRIBUTING.md` says a CLA is required and that external pull requests are not accepted until it is published.
- Every `package.json` declares `"license": "AGPL-3.0-only"`.
- GitHub shows "AGPL-3.0 license" on the repository page.

## TC-0-08 — ADRs are complete and public-safe

**Steps:**

1. Open `docs/adr/README.md` and follow every link in the index.
2. Read ADRs 0001–0007.

**Expected result:**

- Every link opens an ADR; numbers and titles match the index.
- Every ADR has Status, Date, Context, Decision, Alternatives considered and Consequences.
- No ADR contains prices, margins, business plans or references to private decision IDs.
- The decisions match `CLAUDE.md` (stack, invariants) and `docs/PLAN.md`.

## TC-0-09 — The full suite on other e2e databases

**Preconditions:** Docker running, dependencies installed. `POSTGRES_PORT` below is the port the database container already uses (5432 unless `.env` says otherwise).

**Steps:**

1. Run `E2E_DATABASE_NAME=openeduro bash scripts/ci/local.sh`.
2. Run `POSTGRES_PORT=5432 E2E_DATABASE_NAME=openeduro_alt_e2e bash scripts/ci/local.sh`.
3. List the databases: `docker compose exec postgres psql -U openeduro -l`.
4. Drop `openeduro_alt_e2e` and `openeduro_alt_e2e_fresh`.

**Expected result:**

- Step 1 stops at once with "E2E_DATABASE_NAME must be …", before any check runs.
- Step 2 passes. Step 3 lists `openeduro_alt_e2e` and `openeduro_alt_e2e_fresh`; `openeduro_e2e` is unchanged.
- Without these variables the suite uses `openeduro_e2e` and `openeduro_e2e_fresh` on `localhost:5432`.
