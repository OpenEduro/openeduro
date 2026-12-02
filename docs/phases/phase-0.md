# Phase 0 — Setup: development log

What was actually built in Phase 0 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-02 — Repository bootstrap

- **Item:** Repository bootstrap.
- **Change:** commit `f7d7a71` on `main` (first commit, no PR possible on an empty repository).
- **Built:** `CLAUDE.md`, `docs/PLAN.md`, mockups, design system, `.gitignore` (keeps `docs/decisions.md` and `ee/` out), `.editorconfig`, `.nvmrc` (Node 24).
- **Tests:** none (docs only).
- **Deviations:** commercial features and hosted-edition billing moved out of this repository; `PLAN.md` item 1.8 became "Usage counters and limits extension point", and the `Billing` mockup is not part of this repository.
- **Follow-ups:** the bootstrap commit message carries a `Co-Authored-By` trailer by mistake; it stays in history.

## 2026-12-02 — ECC rules

- **Item:** ECC (development tool only) → copy rules into the project.
- **Change:** PR #1.
- **Built:** `.claude/rules/ecc/common/` and `.claude/rules/ecc/typescript/` copied unchanged from ECC 2.2.3 (commit `4adeee6`), with ECC's MIT `LICENSE` and a `SOURCE.txt` explaining provenance and how to update. The ECC plugin itself was already installed (user scope); its hooks stay on.
- **Tests:** no e2e (tooling only, nothing a browser can observe). Manual: `docs/test-cases/0-setup.md` TC-0-01.
- **Deviations:** none.
- **Follow-ups:** none.

## 2026-12-02 — Monorepo, tooling, local stack and CI

- **Items:** Monorepo, Tooling, CI, Local stack.
- **Change:** PR #2 (stacked on PR #1).
- **Built:**
  - pnpm 12 workspaces (`apps/*`, `modules/*`, `packages/*`) + Turborepo 2 tasks `build`, `dev`, `typecheck`, `test`, `test:e2e`.
  - `packages/config`: `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`), flat ESLint config (typescript-eslint strict) with import-boundary rules, Prettier, Vitest defaults, Playwright preset.
  - `apps/web`: Next.js 16 (App Router) with `/` and `/api/health` only. `apps/worker`: empty entry. `modules/`: empty.
  - `docker-compose.yml` (Postgres 18, compose project `openeduro-dev`), `.env.example`, `pnpm dev`.
  - `scripts/ci/local.sh` (full suite) and `scripts/ci/check-private.sh` (blocks `ee/` and `decisions.md`); `.github/workflows/ci.yml` runs `local.sh` with a Postgres 18 service.
- **Tests:** `packages/config/test/import-boundaries.test.ts` (6 Vitest cases, written first and seen failing); `apps/web/e2e/smoke.spec.ts` (2 Playwright cases, seen failing before the app existed). Manual: TC-0-02 … TC-0-05. Full `local.sh` green locally.
- **Deviations:**
  - TypeScript 6.0, not 7.0: typescript-eslint 8.74 supports TypeScript `<6.1`.
  - `db:migrate` / `db:seed` moved to 1.1 (nothing to migrate before MikroORM).
  - The compose project is named `openeduro-dev` because the default name (`openeduro`, from the directory) reused an unrelated older Postgres volume on the maintainer's machine.
  - `<html lang="en">` is fixed until i18n (1.4).
- **Follow-ups:** Postgres service in CI is unused until 1.1.
