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
