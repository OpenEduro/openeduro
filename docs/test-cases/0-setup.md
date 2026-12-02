# Test cases — Phase 0: Setup

Manual checks for the Phase 0 items in `docs/PLAN.md`. Mockup: none (tooling only).

## TC-0-01 — ECC rules load in Claude Code

**Preconditions:** Claude Code 2.1+ with the ECC plugin installed (`/plugin install ecc@ecc`). A fresh clone of this repository.

**Steps:**
1. Open a terminal in the repository root and start `claude`.
2. Run `/memory`.

**Expected result:**
- The loaded memory files include `CLAUDE.md` and every file in `.claude/rules/ecc/common/` and `.claude/rules/ecc/typescript/`.
- No other ECC rule directories (e.g. `golang`, `python`) are loaded.
