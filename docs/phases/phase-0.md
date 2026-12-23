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

## 2026-12-02 — Licensing files and dependency license check

- **Item:** Licensing files.
- **Change:** PR #3 (stacked on PR #2).
- **Built:**
  - `LICENSE`: GNU AGPL-3.0, byte-identical to the gnu.org text. `"license": "AGPL-3.0-only"` in every `package.json`.
  - `CONTRIBUTING.md`: CLA required; external pull requests are not merged until the CLA is published.
  - `packages/config/licenses.js` (allowlist + named exceptions) and `scripts/ci/check-licenses.mjs`, run as a step in `scripts/ci/local.sh` over production dependencies (`pnpm -r licenses list --prod`).
- **Tests:** `packages/config/test/licenses.test.ts` (6 Vitest cases, written first and seen failing). Manual: TC-0-06, TC-0-07. No e2e: nothing a browser can observe.
- **Deviations:**
  - The allowlist is the set of licenses in use today (0BSD, Apache-2.0, BlueOak-1.0.0, BSD-2-Clause, BSD-3-Clause, CC-BY-4.0, ISC, MIT), so any new license type fails the check and gets flagged.
  - One named exception, **approved by the maintainer on 2026-12-02**: `@img/sharp-libvips-*` (LGPL-3.0-or-later), the unmodified, dynamically loaded libvips binary that sharp uses for Next.js image optimization. LGPL allows this in closed-source editions too; distributions must include the LGPL notice (PLAN Phase 7).
- **Follow-ups:** CLA text (lawyer). GitHub private vulnerability reporting was enabled on 2026-12-02.

## 2026-12-02 — Initial ADRs

- **Item:** Initial ADRs 0001–0007.
- **Change:** PR #4 (stacked on PR #3).
- **Built:** `docs/adr/README.md` (index + how to write an ADR) and ADRs 0001 modular monolith, 0002 multi-tenancy with RLS, 0003 technology stack, 0004 open core boundary, 0005 `defineModule` contract, 0006 i18n in two layers, 0007 video provider adapter.
- **Tests:** no e2e (docs only). Manual: TC-0-08.
- **Deviations:** ADR 0004 is "Open core: public AGPL core + private commercial repository" instead of an `ee/` directory in this repository. ADRs carry the architectural reasoning only; business reasoning stays private.
- **Follow-ups:** none.

## 2026-12-23 — ECC removed

- **Item:** ECC (development tool only). Developer's decision: the project no longer uses ECC.
- **Change:** PR (this branch, `chore/drop-ecc`).
- **Built:** `.claude/rules/ecc/` deleted. The working method in `CLAUDE.md` and `docs/PLAN.md` keeps its rules (approved plan, failing test first, e2e tests, manual cases, log, review) without ECC's commands and agents; `/security-review` takes the place of `/security-scan`. `.gitignore` covers local agent files.
- **Tests:** none (docs and tooling only, nothing a browser can observe). TC-0-01 is withdrawn.
- **Deviations:** none.
- **Follow-ups:** none. Earlier log entries still name ECC's agents, as a record of what was run then.
