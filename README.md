<div align="center">

<img src="docs/assets/readme/banner.svg" alt="OpenEduro: your business belongs to you" width="100%">

<h3>The open-source platform for coaches, trainers and consultants<br>to sell courses, digital products, 1:1 sessions and communities.</h3>

<p>
<strong>0% commission.</strong> Payments land in <strong>your own Stripe account</strong>.
<strong>Export everything</strong>, any time. <strong>Self-host it</strong> or let someone host it for you.
</p>

[![CI](https://github.com/OpenEduro/openeduro/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenEduro/openeduro/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-4F46E5)](LICENSE)
![Commission: 0%](https://img.shields.io/badge/commission-0%25-16A34A)
![Status: pre-alpha](https://img.shields.io/badge/status-pre--alpha-D97706)
<br>
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-App_Router-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL with RLS](https://img.shields.io/badge/PostgreSQL-Row--Level_Security-4169E1?logo=postgresql&logoColor=white)
![WCAG 2.2 AA](https://img.shields.io/badge/accessibility-WCAG_2.2_AA-0E7490)
![Languages: Polish and English](https://img.shields.io/badge/i18n-PL_%7C_EN-64748B)

[Why](#why-openeduro) · [Features](#everything-one-expert-needs) · [Screens](#take-a-look) · [Trust](#built-to-be-trusted) · [Architecture](#architecture) · [Quick start](#quick-start) · [Roadmap](#roadmap)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/dashboard-dark.png">
  <img src="docs/assets/readme/dashboard-light.png" alt="OpenEduro creator dashboard with the setup checklist, revenue, orders, active students and course tiles" width="100%">
</picture>

<sub>The creator dashboard, running today. It follows your system theme, in light or dark.</sub>

</div>

---

## Why OpenEduro

You built the expertise, the audience and the content. Yet on most hosted course platforms the business still isn't
quite yours: a cut of every sale, payouts on someone else's schedule, students you can't fully take with you, and
limits that grow with your success.

OpenEduro flips that. It is a complete platform for selling knowledge, and **every piece of it stays yours**.

|                       | Common on hosted course platforms             | OpenEduro                                                       |
| --------------------- | --------------------------------------------- | --------------------------------------------------------------- |
| **Cut of your sales** | Transaction fees or revenue share             | **0%.** OpenEduro takes no application fee                      |
| **Where money goes**  | Collected by the platform, paid out later     | **Straight to your own Stripe account**                         |
| **Your data**         | Partial exports, students tied to the vendor  | **Full export** of your account, platform, students and content |
| **Where it runs**     | The vendor's cloud only                       | **Self-host with Docker**, or use a hosted edition              |
| **Limits**            | Caps on students, courses or products by plan | **No limits** in the open-source app                            |
| **Code**              | Closed                                        | **AGPL-3.0.** Read it, audit it, run it                         |

**Ready for Poland and the EU from day one:** PLN and EUR, BLIK and Przelewy24, NIP validation, VAT and correction
invoices, receipts for unregistered activity, and a Polish + English interface.

## Everything one expert needs

One rule decides what goes into the open-source app: _if a single expert needs it to run their business, it's free._

<table>
<tr>
<td width="50%" valign="top">

### 🧑‍🏫 Creator workspace · ✅ available

Sign-up with email verification or Google, TOTP two-factor sign-in, a guided onboarding (platform address, language,
currency, time zone, brand colour with a contrast check, invoice data), a dashboard with a setup checklist, and a global
search that grows with every module.

</td>
<td width="50%" valign="top">

### 🔓 Data ownership · ✅ available

Download your account and platform data as JSON whenever you like. Deleting the platform is scheduled with a 30-day
grace period. Full ZIP export with files, plus import into another install, arrives in Phase 7.

</td>
</tr>
<tr>
<td valign="top">

### 🎬 Courses & video · 🗓️ Phase 2

Modules and lessons (video, text, audio), drip release, free preview lessons, completion rules, prerequisites and
access duration. Bunny Stream video with resumable uploads and signed playback, or bring your own Bunny or Cloudflare
account.

</td>
<td valign="top">

### 💳 Sales & checkout · 🗓️ Phase 3

Stripe Connect checkout with cards, BLIK and Przelewy24. Subscriptions, installments and refunds. Ebooks, bundles,
consultation packages and free lead magnets. Coupons, add-on offers right in checkout, and automatic invoices.

</td>
</tr>
<tr>
<td valign="top">

### 🧱 Pages & themes · 🗓️ Phase 4

A drag-and-drop page builder with per-device control over spacing, size and typography. Templates, publishing and
versioning, plus a Theme SDK for your own look.

</td>
<td valign="top">

### 🔀 Funnels · 🗓️ Phase 4b

A visual funnel canvas (page → wait → condition → offer), A/B tests that pick a winner automatically, conversion per
step, and MailerLite / ActiveCampaign integration.

</td>
</tr>
<tr>
<td valign="top">

### 🎓 Quizzes, assignments & certificates · 🗓️ Phase 5

Question pools, timed attempts and pass thresholds. File, recording or text assignments with feedback. Certificates
with QR codes and a public verification page.

</td>
<td valign="top">

### 📅 1:1 bookings · 🗓️ Phase 5

Availability, buffers, notice periods and cancellation policy. Google Calendar sync, Meet and Zoom links, paid bookings
through checkout. No session notes or health data stored, ever.

</td>
</tr>
<tr>
<td valign="top">

### 💬 Community · 🗓️ Phase 6

Course-linked, paid or private communities with posts and comments, link policy, pre-approval, banned words, reports
and a moderation queue.

</td>
<td valign="top">

### 🌍 Translation, API & self-host · 🗓️ Phase 7

Translate courses and pages per language, a versioned REST API with signed webhooks, basic team roles, and a
one-command `docker compose up` self-host package.

</td>
</tr>
</table>

## Take a look

**Running today:** sign-in, account and data screens from the current build, shown in English.

<table>
<tr>
<td width="33%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/login-dark.png">
  <img src="docs/assets/readme/login-light.png" alt="Creator sign-in screen">
</picture>
<p align="center"><sub>Sign in: email, Google or two-factor</sub></p>
</td>
<td width="33%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/account-dark.png">
  <img src="docs/assets/readme/account-light.png" alt="Account settings with profile, panel language, theme and password change">
</picture>
<p align="center"><sub>Account: language, theme, password, sessions</sub></p>
</td>
<td width="33%">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/data-privacy-dark.png">
  <img src="docs/assets/readme/data-privacy-light.png" alt="Data and privacy settings with data export and account deletion">
</picture>
<p align="center"><sub>“Your data belongs to you: export it at any time”</sub></p>
</td>
</tr>
</table>

**Coming next:** screens from the [design mockups](docs/mockups) (Polish UI copy) that the next phases implement.
Student areas carry the creator's own brand, not OpenEduro's.

<table>
<tr>
<td width="50%">
<img src="docs/assets/readme/course-editor.png" alt="Course editor mockup with modules and video, text, quiz and assignment lessons">
<p align="center"><sub>Course editor: modules, lessons, quizzes and assignments, reorderable by drag or keyboard</sub></p>
</td>
<td width="50%">
<img src="docs/assets/readme/student-course.png" alt="Student course page mockup in the creator's orange brand colour with progress per module">
<p align="center"><sub>Student area in the creator's brand, with progress per module</sub></p>
</td>
</tr>
</table>

<p align="center">
<img src="docs/assets/readme/student-home-mobile.png" alt="Mobile student home mockup with continue-watching card and course list" width="260">
&nbsp;&nbsp;&nbsp;
<img src="docs/assets/readme/lesson-mobile.png" alt="Mobile lesson mockup with video player and mark-as-complete button" width="260">
<br>
<sub>Mobile-first for students: continue where you left off, watch, mark complete</sub>
</p>

## Built to be trusted

A platform that holds other people's businesses has to be boring in the best way. These are the project's
non-negotiable rules, and most are already checked by tests and CI:

- 🛡️ **Tenant isolation in the database, not just the code.** Every business table carries `tenant_id` with
  PostgreSQL Row-Level Security. Every table gets an automated cross-tenant isolation test, a coverage check fails the
  build if any reachable table lacks RLS, and the app refuses to connect with a role that could bypass it.
- 🔐 **Secure by default.** TOTP two-factor sign-in, login rate limiting, input validated at the edge with shared
  schemas. Signed webhooks, short-lived signed media URLs, and no secrets or personal data in logs are project rules.
- ♿ **Accessible: WCAG 2.2 AA.** Text contrast is tested for every colour pair in the design tokens, axe runs in the
  end-to-end tests, everything works from the keyboard, and every drag-and-drop has a button alternative.
- 🌍 **Multilingual from the first line.** Polish and English ship together, a lint rule blocks hard-coded UI text,
  and each platform can override any interface text.
- 🧩 **Modular by design.** Business modules are framework-agnostic TypeScript with typed contracts and events. They
  never touch each other's tables, so features stay independent and replaceable.
- 🤝 **Privacy by design.** Bookings never store session notes or health data. Marketing consent is opt-in and
  recorded with its exact wording.
- ✅ **Tested and documented.** Each change starts with an approved plan and a failing test, and ships with Playwright
  end-to-end tests and manual test cases. Every architectural choice is recorded in an [ADR](docs/adr).
- ⚖️ **License-clean.** Production dependencies must be permissively licensed; a check in CI enforces it.

## Architecture

A modular monolith: one deployable app, with business logic split into independent modules.

```mermaid
flowchart LR
    users(["Creators & students"]) --> web
    subgraph app["OpenEduro: one Docker deployment"]
        web["apps/web<br/>Next.js UI + thin handlers"]
        worker["apps/worker<br/>background jobs"]
        platform["@openeduro/platform<br/>module registry · typed event bus"]
        modules["modules/*<br/>organization · courses · payments · booking · …<br/>framework-agnostic TypeScript"]
        web --> platform
        worker --> platform
        platform --> modules
    end
    modules --> db[("PostgreSQL<br/>tenant_id + Row-Level Security")]
    modules -.-> services["Stripe Connect · Bunny Stream<br/>S3 storage · email"]
```

| Layer         | Choice                                                                    |
| ------------- | ------------------------------------------------------------------------- |
| Language      | TypeScript (strict) everywhere, pnpm workspaces + Turborepo               |
| Web           | Next.js App Router, React, Tailwind, shadcn/ui (Radix), Lucide, Geist     |
| Data          | PostgreSQL with Row-Level Security, MikroORM                              |
| Auth          | Better Auth with organizations (one organization = one tenant)            |
| Jobs          | pg-boss, on the same PostgreSQL (no Redis needed)                         |
| Payments      | Stripe Connect, on the creator's own account                              |
| Video & files | Bunny Stream first, Cloudflare Stream next; any S3-compatible storage     |
| i18n          | next-intl, Polish and English, per-platform text overrides                |
| Tests         | Vitest (unit + integration on real PostgreSQL) and Playwright (e2e + axe) |

<details>
<summary><strong>Repository layout</strong></summary>

```
apps/web        Next.js: UI + thin route handlers and server actions. No business logic here.
apps/worker     Background jobs (pg-boss). Imports the same modules as web.
modules/*       Business modules. Framework-agnostic TypeScript; never import Next.js.
packages/*      Shared: platform, db, auth, i18n, ui, design-tokens, config, testing, app.
docs/           PLAN.md, adr/, mockups/, design-system.json, test-cases/, phases/
```

</details>

## Quick start

You need **Node.js 24**, **pnpm 12** and **Docker**.

```bash
git clone https://github.com/OpenEduro/openeduro.git
cd openeduro
cp .env.example .env
pnpm install
docker compose up -d --wait   # PostgreSQL + Mailpit
pnpm db:migrate               # schemas, auth tables and job queues
pnpm db:seed                  # demo platform "Akademia Anny"
pnpm dev                      # http://localhost:3000
```

Sign in as `anna@example.com` / `Demo12345!` (local demo data only). Every email the app sends lands in Mailpit at
http://localhost:8025.

<details>
<summary><strong>More commands</strong></summary>

```bash
pnpm lint                  # ESLint, including the no-literal-UI-text rule
pnpm typecheck             # TypeScript across the workspace
pnpm test                  # Vitest: unit + integration, incl. tenant isolation
pnpm test:e2e              # Playwright end-to-end tests
bash scripts/ci/local.sh   # the full suite, the same steps CI runs
```

</details>

> [!NOTE]
> OpenEduro is in active development and not production-ready yet. A one-command self-host package is part of
> Phase 7, the public launch.

## Roadmap

| Phase  | Scope                                                                                  | Status         |
| ------ | -------------------------------------------------------------------------------------- | -------------- |
| **0**  | Repository, tooling, CI, first architecture decisions                                  | ✅ Done        |
| **1**  | Foundation: tenancy + RLS, auth, modules, i18n, UI kit, onboarding, dashboard          | 🚧 In progress |
| **2**  | Courses and video                                                                      | 🗓️ Planned     |
| **3**  | Sales: Stripe Connect checkout, products, coupons, invoices → **private beta**         | 🗓️ Planned     |
| **4**  | Page builder and Theme SDK                                                             | 🗓️ Planned     |
| **4b** | Funnels: canvas editor, A/B tests, mailing integrations                                | 🗓️ Planned     |
| **5**  | Quizzes, assignments, certificates, 1:1 bookings                                       | 🗓️ Planned     |
| **6**  | Community                                                                              | 🗓️ Planned     |
| **7**  | Content translation, public API + webhooks, full export, self-host → **public launch** | 🗓️ Planned     |

The detailed plan, item by item, lives in [`docs/PLAN.md`](docs/PLAN.md). Finished work is logged in
[`docs/phases/`](docs/phases).

## Open core, honestly

OpenEduro is funded by a hosted edition and by features that only teams and organizations need. The line is simple
and written down in [ADR 0004](docs/adr/0004-open-core-boundary.md):

|                     | Open source (this repository)                                                                                             | Commercial                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Who it's for**    | A single expert running their business                                                                                    | Teams, organizations and agencies                                                   |
| **What's included** | Courses, video, sales, pages, funnels, quizzes, certificates, bookings, community, translation, API, export, self-hosting | SSO, advanced roles, audit log, multiple organizations, agency white-label, hosting |
| **Limits**          | None                                                                                                                      | Plans of the hosted edition                                                         |

No paywalls inside the core features, and nothing in the open-source app depends on commercial code.

## Contributing

Issues, bug reports and ideas are very welcome. Please open an issue with steps to reproduce, the expected result and
the actual result.

External pull requests can be merged only after the Contributor License Agreement is published. See
[`CONTRIBUTING.md`](CONTRIBUTING.md) for the details and how we work.

Found a security issue? Please don't open a public issue. Use
[private vulnerability reporting](https://github.com/OpenEduro/openeduro/security/advisories/new) instead.

## License

OpenEduro is licensed under the [GNU AGPL-3.0](LICENSE). You can use, study, modify and self-host it freely. If you
offer a modified version as a service, you share your changes with its users.

<div align="center">
<br>
<sub>Made for experts who would rather own their business than rent it.</sub>
</div>
