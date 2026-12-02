# 0004 — Open core: public AGPL core + private commercial repository

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

OpenEduro is open source so that creators can always leave with their data or run it themselves. It is funded by a hosted edition and by commercial features for teams and organizations. We need a rule for what is free, a licence that keeps the core open even when someone hosts it, and a code layout that keeps commercial code out of the open-source tree.

## Decision

**What is free.** Everything a single expert needs to run their business is open source. Features needed only by teams and organizations are commercial: SSO, advanced roles, multiple organizations, audit, agency white-label. Test for every new feature: does a single expert need it to run the business? Yes → open source. No, only a team or organization needs it → commercial.

**Licence.** The core is **AGPL-3.0**: whoever runs a modified version as a service must offer its source to its users. Contributors sign a **CLA** before their first contribution is merged, so the maintainer can also distribute the core under a commercial licence.

**Layout.**

- This public repository contains only the open-source core.
- Commercial features and the hosted edition (billing, plan limits, operations) live in a separate private repository.
- The core never imports, references or assumes that code. Commercial code plugs in only through `defineModule` (0005) and explicit extension points that have a working open-source default. Example: usage limits are an extension point whose default allows everything.
- The core runs fully on its own; self-hosted installs have no limits.
- `ee/` directories and private planning documents are blocked by `.gitignore` and by a check in `scripts/ci/local.sh`; imports of `ee/`, `@openeduro/ee*` and `@openeduro/cloud*` are blocked by lint.

**Dependencies.** Production dependencies must be permissively licensed. A third-party GPL/AGPL dependency would bind the commercial editions too. `scripts/ci/check-licenses.mjs` enforces an allowlist; any new licence type needs maintainer approval.

## Alternatives considered

- **MIT / Apache-2.0:** anyone can close the code and offer it as a competing hosted service.
- **GPL-3.0:** does not cover software offered over a network (the SaaS loophole).
- **BSL / FSL:** not open source.
- **Everything open, only hosting paid:** no revenue from organizations that self-host.
- **Paid features chosen per feature** (e.g. paid certificates or bookings): a single expert would hit paywalls, which contradicts the reason the project is open; it invites forks.
- **Commercial code in an `ee/` directory of this repository:** mixes two licences in one tree and puts commercial code in public; kept separate instead.

## Consequences

- External pull requests cannot be merged until the CLA text is published (`CONTRIBUTING.md`).
- Every place where commercial behaviour is needed must be designed as an extension point with an open-source default.
- The trademark "OpenEduro" protects against third parties selling hosting under the same name.
