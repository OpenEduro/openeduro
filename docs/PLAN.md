# OpenEduro — delivery plan

This file is the scope and order of work for the open-source app. Architecture decisions behind it are in `docs/adr/`.
Work top to bottom. Mark items `[x]` when merged. When scope changes, update this file in the same PR.

**Estimate:** about 57–72 weeks of work for one person with AI assistance, ±30–50%.
**Milestones:**

- private beta after Phase 3 (around months 5–6);
- public launch after Phase 7 (around months 16–17).

| Phase | Scope                                                                                                                     | Weeks (cumulative) | Exit                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------- |
| 0     | Repo, tooling, ECC, first ADRs                                                                                            | — (week 1)         | CI green on empty skeleton                                                             |
| 1     | Foundation: tenancy + RLS, auth, module system, i18n, app shell, onboarding, usage limits extension point, Puck prototype | 1–10               | Creator can sign up, finish onboarding, see the dashboard; tenant isolation tests pass |
| 2     | Courses + video                                                                                                           | 11–17              | Creator builds a course with video lessons; student watches it                         |
| 3     | Sales                                                                                                                     | 18–22              | Student pays via Stripe Connect and gets access → **private beta**                     |
| 4     | Page builder (Puck, per-device controls) + Theme SDK                                                                      | 23–38              | Sales pages built in the builder, theme switch works                                   |
| 4b    | Funnels (canvas editor, A/B, mailing integration, in-checkout offers)                                                     | 39–50              | Reference funnel ebook → webinar → course runs end to end                              |
| 5     | Quizzes, certificates, bookings                                                                                           | 51–57              | Exam → certificate → public verification; paid 1:1 booking                             |
| 6     | Community                                                                                                                 | 58–63              | Posts, comments, reports, moderation                                                   |
| 7     | Content translation, public API + webhooks, data export, self-host package                                                | 64–72              | `docker compose up` works on a clean machine → **public launch**                       |

---

## Phase 0 — Setup (week 1)

- [x] **Repository bootstrap.** Open-source repo with `CLAUDE.md`, `docs/` and guards that keep private material out (`.gitignore` for `docs/decisions.md` and `ee/`).
- [x] **ECC (development tool only).** Installed in Phase 0; removed on 2026-12-23 (developer's decision, `docs/phases/phase-0.md`).
- [x] **Monorepo.** pnpm + Turborepo, with the layout from `CLAUDE.md`. Workspaces: `apps/web`, `apps/worker`, `modules/*`, `packages/*`.
- [x] **Licensing files.**
  - [x] `LICENSE` (AGPL-3.0) at the root.
  - [x] `CONTRIBUTING.md` stating that a CLA is required before the first external PR, and that external PRs are not accepted until it is in place. The CLA text needs a lawyer.
  - [x] Dependency license check: permissive licenses only.
- [x] **Tooling.** TypeScript strict, ESLint, Prettier, Vitest and Playwright configured once in `packages/config`.
- [x] **CI.** GitHub Actions running install → lint → typecheck → test → build → e2e on each PR, with Postgres as a service. `scripts/ci/local.sh` runs the same steps locally.
- [x] **Local stack.** `docker compose` with Postgres, plus `pnpm dev`. (`db:migrate` and `db:seed` arrive with MikroORM in 1.1.)
- [x] **Initial ADRs** in `docs/adr/`:
  - [x] 0001 Modular monolith, framework-agnostic modules
  - [x] 0002 Multi-tenancy: shared DB + `tenant_id` + RLS
  - [x] 0003 Technology stack
  - [x] 0004 Open core: public AGPL core + private commercial repository
  - [x] 0005 Module/plugin contract `defineModule`
  - [x] 0006 i18n: two layers
  - [x] 0007 Video provider adapter, Bunny first

## Phase 1 — Foundation (weeks 1–10)

### 1.1 Database and tenancy

- [x] **`packages/db`.**
  - [x] MikroORM setup with a base entity carrying `tenant_id`.
  - [x] RLS policies through MikroORM's native RLS support.
  - [x] Tenant context set per transaction, safe with connection pooling.
- [x] **Test helper.** `packages/testing` gets a helper that creates two tenants and asserts cross-tenant reads and writes fail. Every module must use it.
- [x] **Scripts.** `pnpm db:migrate` (MikroORM; the Better Auth CLI joins in 1.2). `pnpm db:seed` moved to 1.2.
- [x] **Done when:** a sample table plus its isolation test pass in CI.

### 1.2a Auth backend and organizations

- [x] **Setup.** Better Auth + organization plugin in the `auth` schema, migrated by `pnpm db:migrate` with Better Auth's own migration engine. Organization = tenant (UUID ids). See ADR 0009.
- [x] **Seed.** `pnpm db:seed`: demo tenant "Akademia Anny" (owner `anna@example.com`).
- [x] **Email.** SMTP adapter; Mailpit catches email in development and e2e. Verification and reset emails in PL and EN.
- [x] **Done when:**
  - [x] Playwright (at the API level) covers sign up → verify email → log in → reset password.
  - [x] Rate limiting is on for login: 5 attempts per 15 minutes per client IP.

### 1.3 Module system and events

- [x] **`defineModule` and module registry** (`@openeduro/platform`, ADR 0010).
  - [x] Each module contributes its entities, migrations, events, job listeners and i18n messages. Routes, admin pages, settings and permissions are added with their first consumers (1.5, 1.6, Phase 7).
  - [x] Typed in-process event bus (zod payloads). `job` listeners run through pg-boss in `apps/worker`, queued in the emitting transaction.
- [x] **RLS coverage check** for every table the app role can reach (`auth` and `pgboss` exempt).
- [x] **Done when:** a sample module registers, emits an event, and a second module reacts in a job.

### 1.4 i18n

- [x] **Messages.** next-intl. Module JSON messages are merged with tenant overrides from the database (the `i18n` module). PL and EN, with a fallback to Polish; a tenant adds a language by adding overrides (ADR 0011).
- [x] **Done when:** a missing key falls back, a DB override wins, and nothing user-facing is hardcoded (enforced by the `openeduro/no-literal-ui-text` lint rule).
- [ ] **Later (settings screens):** a panel to edit, export and import overrides, with ICU syntax validation.

### 1.5 Design tokens, UI kit and app shell

- [x] **Tokens** (1.5a). `packages/design-tokens` built from `docs/design-system.json`, as CSS variables for light, dark and system modes; a test checks WCAG AA contrast for every text/background pair. Apply the WCAG AA contrast fixes:
  - status text uses darker shades (`#166534`, `#92400E`);
  - `textMuted` is never used for text;
  - the Warm theme primary is `#C2410C` (public themes, Phase 4).
- [x] **UI kit.** `packages/ui` on shadcn/ui:
  - [x] (1.5a) Button, Input, Select, Checkbox, Radio cards, Textarea with counter, Badge, Card, Skeleton, Progress;
  - [x] (1.5b) Dialog, Snackbar, Tabs, Breadcrumbs, EmptyState;
  - [x] **DataList** (search + pagination + no-results + empty/loading/error/limit states);
  - [x] **Form** with inline errors, error summary and a sticky save bar;
  - [x] **FullScreenEditor** shell.
- [x] **Creator shell** (1.5c, under `/admin`, ADR 0012). Topbar (logo, global search, help, avatar → `Account`) and the grouped sidebar with "Utwórz" and an empty usage extension slot (filled only by a hosted edition). Mockup: `Main`.
- [x] **Done when:**
  - [x] Components have tests and keyboard navigation.
  - [x] axe checks pass in Playwright on the shell.

### 1.2b Auth screens (after 1.4 and 1.5: they need i18n and the UI kit)

- [x] **Screens.** `Login`, `Register` (password strength, "account already exists" message; no terms or newsletter checkbox in the open-source app, ADR 0013), `ForgotPassword` (does not reveal whether the account exists), `NewPassword` (expired-link variant). Continue with Google. Validation reuses the rules exported by `@openeduro/auth`.
- [x] **Done when:** Playwright drives sign up → verify email → log in → reset password through the browser, including the error states from the mockups.

### 1.6 Onboarding and tenant setup

Mockups `Onboarding1`–`Onboarding8`. Only Platform and Language & currency are required; skipped steps become items in the dashboard "Dokończ konfigurację" list. A step joins the wizard with the module that owns its data (ADR 0014).

- [x] **1.6a Platform and wizard.** `organization` module (settings with RLS); About you → Platform (name, unique address) → Language & currency (and time zone) → Done; the panel sends creators to the wizard until it is done. One platform per installation in the open-source app, as an extension point for a hosted edition (ADR 0014).
- [x] **1.6b Brand, invoice data and the setup list.** Brand (color with contrast ≥ 4.5:1) → Invoice data (NIP checksum, VAT status; also a private person selling as unregistered activity, without a NIP); the dashboard's "Dokończ konfigurację" list.
- Moved (developer's decision, ADR 0014):
  - the Payments step (Stripe Connect link) and its list item come with the payments module (Phase 3);
  - First course or import and its list items come with the course module (Phase 2);
  - the logo comes with file storage (the first uploads, Phase 2);
  - tenant resolution by subdomain comes with the student screens (Phase 2).
- [x] **Done when:** e2e completes onboarding with skips, and the dashboard shows the correct checklist.

### 1.7 Dashboard and account

- [x] **`Main`:** setup checklist, KPI tiles, to-do list, recent orders, courses. Use real empty states until the data exists.
- [x] **`Account`:** profile, password change, TOTP two-factor authentication, sessions.
- [x] **`SearchResults`:** global search across modules, extended phase by phase. (1.7: the page, its empty states and the "/" shortcut; the module search contract arrives with the first searchable module in Phase 2.)
- [x] **`DataPrivacy`:** data export and account deletion. (1.7: JSON export and the 30-day scheduled deletion, ADR 0015; the full ZIP export in Phase 7.)

### 1.7b Account follow-ups (developer's decisions after 1.7)

- [x] **Two-step verification for Google sign-in:** a Google sign-in of someone with 2FA on goes to the code screen instead of the panel; sign-in with a Google id token is refused (ADR 0016).
- [x] **Deletion notices:** the owners are emailed when the platform's deletion is requested and when it is cancelled; the deletion events are split into scheduled, due and cancelled (ADR 0017).

### 1.8 Usage limits extension point

Developer's decision (ADR 0018): the open-source app is never limited; only OpenEduro Cloud limits its own installations.

- [x] **Limits extension point.** `usageLimits` in `defineModule`, asked through `usageGate(registry).assertCanCreate()` before creating a course, product, community, page, funnel, file or seat. Only creating can be limited, never access. No module in this repository provides limits.
- Moved out: the usage counters and the sidebar usage block belong to the hosted edition, which counts through the modules' public functions. Watch hours stay with the video module (ADR 0007).
- [x] **Done when:** the extension point is tested, and the app runs with no limits end to end.

### 1.9 Puck prototype (2 weeks, time-boxed)

- [x] **Goal.** Prove per-device controls (desktop / tablet / mobile) for spacing, size, typography and alignment, implemented as custom Puck fields. Content stored as JSON and rendered with `<Render>`. Added (developer's decision): search engine needs (semantic HTML, the page's title and description, no editor code on the public page) and measurements.
- [x] **Output.** ADR 0019: Puck works, with conditions for Phase 4 (prototype at `/dev/builder`, behind `ENABLE_UI_SHOWCASE`).

### 1.10 Builder: style system and elements (developer's decision after 1.9)

Grown in the `/dev` prototype without saving; the pages module and the Theme SDK stay in Phase 4. The developer's decisions: five fixed devices, hover/focus/active states, structured CSS controls plus a block's own CSS and the page's global CSS, hiding per device with a warning, reusable classes (ADR 0020).

- [x] **B1. Style foundation.** Five devices (desktop base, inheriting down to tablet and phone and up to wide and ultra-wide), states, one stylesheet compiled per page from checked values, colours with a contrast warning, hiding with a search engine warning (ADR 0020, superseding ADR 0019's rendering).
- [x] **B2. Elements.** A container with a choice of tag (`section`, `article`, `nav`, `header`, `footer`, `aside`, `div`) and flex or grid layout, headings `h1`–`h6`, rich text with a safe renderer (Puck's own rendering sets stored HTML unsanitised), a quote, a definition list, a divider, a table, an expandable section (`details`), icons, button links with a new tab and `rel`; text edited in place in the preview; a table edited on the page (cells in place, rows and columns added and removed, column widths and row heights per device by dragging, by keyboard or in the panel); a colour picker; heading structure warnings (ADR 0022).
- [x] **B3. Style panel.** The Treść · Styl · Zaawansowane tabs of the mockup and every CSS group (layout, spacing, size, position, typography, background, border, effects, transitions and transforms), so that almost every CSS property can be set per device (the developer's request during B2), copying styles; ADR 0019's editor conditions (inserting and moving blocks without dragging, the axe findings). The developer's requests during B3: the box model drawn as in the developer tools, a colour chosen in one row without a HEX field, and the table edited with a "−" in a column's or row's corner and a "+" in the middle of an edge (ADR 0024).
- [x] **B4. Classes and custom CSS.** Reusable classes; a block's own CSS (scoped to the block, per device) and the page's global CSS (scoped to the page), parsed with css-tree against allowlists, the page isolated as a stacking context (ADR 0020 and 0026).
- Moved to their modules: images and video (file storage and the video module, Phase 2), embeds (allowlisted `iframe`, with the video module), forms (funnels and mailing, Phase 4b).

## Phase 2 — Courses and video (weeks 11–17)

- [x] **Job queue maintenance** (before the first module with `job` listeners ships): pg-boss maintenance in the worker (expire stuck jobs, delete finished ones) with short retention per queue (ADR 0010). Run by the worker as the application role; finished jobs are kept a day (ADR 0021).

Developer's decision (ADR 0023): the rest of the phase ships as 2.1, 2.2 and 2.3, each completing whole points; their dependencies decide the order.

### 2.1 Courses

- [x] **Course module.** Courses, modules and lessons (video / text / audio), ordered by drag and drop plus up/down buttons, for lessons too and between modules. Release (at once, days after enrolment, a date), completion rule and free preview are stored here and applied in 2.3. A course starts empty or as a copy of another; it is published once it has a lesson.
- [x] **Creator screens.** `CourseList`, `NewCourse`, `CourseEditor` (Program tab), `ModuleEditor`, `LessonEditor` (title, kind, release, completion, free preview), `CourseSettings` (address, visibility). Public address `/courses/<slug>`: routes are in English (developer's decision).
- [x] **Search contract** (from 1.7): `search` in `defineModule`; courses are the first searchable module.
- [x] **Platform follow-ups:** migrations generated from entities (`pnpm db:migration`) with a schema drift check (ADR 0010); the read-only usage question, a refusing gate for module tests and type-aware `no-floating-promises` (ADR 0018).
- Moved (developer's decisions): a lesson's content is edited in the page builder after 1.10 B3; price, compare-at price and installments come with payments (Phase 3); access duration, prerequisite course and capacity with enrolments (2.3); the certificate and community switches with their modules (Phases 5 and 6).

### 2.2 Video and files

- [x] **Video module.** Adapter interface with two providers (ADR 0025): the installation's storage (MP4/WebM without adaptive bitrate, the default) and Bunny Stream: resumable direct upload (TUS), status webhooks with signature verification, signed playback, watch hours from the library's statistics. One Bunny library per platform, the creator's own (developer's decision); its keys are sealed with `ENCRYPTION_KEY`.
- [x] **File storage** (S3-compatible, SeaweedFS locally): lesson audio and files to download, the logo in the Brand step (ADR 0014), stored videos; signed uploads and downloads, background deletion.
- [x] **Screens.** `LessonEditor` upload states, `SettingsVideo`; the "Kurs wideo" template in `NewCourse`.
- Moved (developer's decisions): the creator's own Cloudflare Stream account, captions and moving videos to another provider come with "Video extras" (Phase 7); the hosted edition's "OpenEduro" option and spending cap live in its own repository.

### 2.3 Student area

Developer's decisions (ADR 0028): 2.3 ships as 2.3a, 2.3b and 2.3c; students are members of the platform with the role `student`; sign-in links only for students without two-step verification; host-only sessions per platform address.

#### 2.3a Access

- [x] **Tenant resolution** by subdomain (moved from 1.6): the student area is served at `<address>.<PLATFORM_DOMAIN>`, and the app's own address serves the installation's only platform. Custom domain comes later. A platform with a scheduled deletion is closed there too (ADR 0015).
- [x] **Student accounts and sign-in:** `StudentLogin` (magic link + password, the platform's own password reset), a basic `StudentHome`; students never reach the panel.
- [x] **Enrolments.** `CourseStudents` (adding a student by hand, welcome email, CSV export), access duration, prerequisite course and capacity in `CourseSettings`; monthly active students for the hosted edition. Students join the panel search with `Students` (Phase 3, developer's decision).

#### 2.3b Learning

- [x] **Student screens** (creator-branded): `StudentHome` with progress and "Kontynuuj", `StudentCourse`, `Lesson` (drip / no-access variants, prerequisite, mark complete, basic comments), `LessonMobile`, `StudentHomeMobile`; files to download and audio for students.
- [x] **Progress:** release and completion rules applied (watching 90% completes a video lesson, from the player's heartbeats; the "Ukończ" button otherwise), resume position, watch hours of videos played from storage.

#### 2.3c Lesson content and onboarding

Developer's decisions (ADR 0031): lessons share the page builder and its document format with pages (a lesson variant, no copy); lesson images are private behind an access check; the onboarding step offers a video course or an empty one.

- [x] **Lesson content** in the page builder (a builder document per lesson, validated by the shared page-document package of the pages module), rendered for students.
- [x] **Onboarding additions** (ADR 0014): the "Pierwszy kurs" step (template or empty course; the student import comes with `Students` in Phase 3); the setup list item "Utwórz pierwszy kurs" came with 2.1.
- [x] **Done when:** e2e covers creating a course with a video lesson, enrolling a student manually, watching it, and seeing progress update.

## Phase 3 — Sales → private beta (weeks 18–22)

- [x] **Payments module** (ADR 0030).
  - Stripe Connect onboarding with states (not connected / verifying / connected / needs action).
  - The onboarding step "Płatności" and the setup list item "Połącz Stripe" (ADR 0014).
  - Listens to `organization.deletion-scheduled` (emitted when the deletion is requested): cancels the students' active subscriptions (ADR 0015, 0017).
  - Checkout with card, BLIK and Przelewy24. BLIK cannot be used for recurring payments.
  - Refunds, plus subscriptions and installments with card.
  - Developer's decisions (ADR 0030): full-dashboard Stripe accounts through Connect, or a platform's own keys on an installation without a Connect platform; the course's price is what is sold until the products module; our own checkout page with Stripe's Payment Element (no own BLIK field or bank picker); installments by card as a subscription that ends; the refund dialog comes with the creator screens.
- [x] **Products module** (ADR 0032). Ebook/file and bundle; free products with a lead-magnet flag (price 0).
  - Developer's decisions (ADR 0032): subscription products come with the community module (Phase 6) and consultation packages with bookings (Phase 5); one creator panel "Produkty" for courses and products; one cart for everything, kept in the browser and priced by the server; no minimum or maximum price of the app's own, installments for products too; free products with an optional email confirmation (double opt-in).
- [x] **Coupons** (ADR 0034), and the **"Dodaj do koszyka teraz"** offers under the checkout summary: at most 2 offers, added to the same payment.
  - Developer's decisions (ADR 0034): coupons for everything, courses, products or chosen items, for everyone or an email list; limits in total, per person and by cart value; a use returns only with a full refund; a cart discounted to 0 skips Stripe; up to 2 offers per course or product; one neutral refusal for list and per-person checks.
- [x] **Invoicing** (ADR 0033). Invoice data, numbering pattern with `{NR}`, VAT active or exempt, correction invoice on refund.
  - A private seller (unregistered activity, 1.6b) issues receipts (rachunki) instead of invoices and keeps a simple sales record; the panel warns before the revenue limit is reached.
  - Developer's decisions (ADR 0033): documents are issued by the creator's own invoicing service (Fakturownia, inFakt or wFirma; it numbers them and sends them to KSeF), never by OpenEduro; nothing is issued without a connected service (a CSV of paid orders instead); VAT rates 23/8/5/0/zw plus the platform's own; corrections on every refund; the sales record without a revenue-limit warning (the limit changes every year).
- [x] **Transactional emails** (ADR 0036). Course access, order confirmation, login link (mockups `Email*`).
  - Developer's decisions (ADR 0036): our own HTML layout in the platform's brand (no email framework), for every email to students; the order confirmation names the invoicing service, which emails the invoice itself (ADR 0033); a purchase brings two emails, the confirmation and the access; sends from jobs are retried.
- [x] **Creator screens.** `ProductList`, `ProductEditor`, `ProductBuyers`, `Orders`, `OrderDetail` (refund dialog), `Subscriptions`, `Coupons`, `SettingsPayments`, `Students`, `StudentDetail` (with students in the panel search and the CSV student import, from 2.3).
  - Developer's decisions (ADR 0039): `Subscriptions` ships as "Raty", installment plans only, until subscription products come with Phase 6; an unpaid installment suspends access after 14 days and paying opens it again.
- [x] **Student and public screens** (ADR 0041). `Storefront`, `Checkout`, `ThankYou`, `StudentPurchases`, `StudentAccount`, `NotFound`.
  - Developer's decisions (ADR 0041): simple product pages from the product's data now, next to the builder's pages; an address without a published home page opens the catalogue; the catalogue's photo and headline come with `SettingsBrand` (Phase 4); a student cannot cancel installments but can pay an overdue one; deleting an account is confirmed by email, keeps orders and invoices, and waits until installments are paid.
- [x] **Creator's legal links** (ADR 0042). The creator sets the terms and privacy policy URLs in the panel's settings; `Checkout`, `LeadMagnet` and the student sign-up show them where students accept them (ADR 0013).
- [x] **Marketing consent** (ADR 0042). An optional, unticked "news and offers" checkbox on `Checkout`, `LeadMagnet` and `StudentAccount`. Each consent is stored with its time and the consent text (GDPR proof) and can be withdrawn; the mailing integration (Phase 4b) sends only to students who consented.
  - Developer's decisions for both (ADR 0042): without links the shop still sells and the panel warns; with one link the checkbox names only that document; a fixed marketing text in both languages; students added by hand or by CSV have no consent; deleting an account removes the marketing consent and keeps those given with an order; changed documents are not accepted again; a marketing consent counts at once, and with an emailed confirmation once the link is confirmed. There is no student sign-up, so the login screen shows the links only. `LeadMagnet` takes both with its own screen (Phase 4).
- [ ] **Done when:** e2e in Stripe test mode covers buying a course with a coupon and an added offer, getting access, and a refund that removes access. Then run `/security-review` and **open the private beta**.
  - Ready (ADR 0045): `pnpm test:stripe`, refunds that fail, the review of the sales area. Left: a run with real test keys and the checklist in `docs/test-cases/3-beta-readiness.md`; the developer opens the beta.

## Phase 4 — Builder and Theme SDK (weeks 23–38)

- [x] **Pages module** (ADR 0027).
  - Puck editor with sections, containers and columns, plus per-device controls (based on the 1.9 result, ADR 0019).
  - From the prototype (ADR 0019):
    - move its code into the module and the Theme SDK, and validate the JSON on save;
    - add non-drag ways to insert and move blocks, and fix the other accessibility gaps of Puck's editor;
    - give public pages their own minimal root layout, with the page's `lang`.
  - Search engines (developer's decision in 1.9): canonical URL, Open Graph, structured data (JSON-LD `Course`), a sitemap, images with `alt` and dimensions.
  - Templates, publishing and versioning.
  - Developer's decisions (ADR 0027): the document's code went to the `@openeduro/page-document` package; the blocks and the editor stay in `apps/web/page-builder` until the Theme SDK; JSON-LD `Course` moved to `SalesPage`, where a page is tied to a course; the image block came with this item; public pages are served on the platform's address through the student area's host resolution (2.3a).
- [x] **Theme SDK** (ADR 0040).
  - Tokens map to CSS variables.
  - Theme components are registered as Puck blocks, carry version metadata and are isolated from Core UI.
  - In Cloud, only official or verified code themes are allowed.
  - Developer's decisions (ADR 0040): Default, Warm and Minimal; one theme for a platform, chosen in `SettingsBrand`; the brand colour replaces the theme's primary colour; only built pages, light only; a theme's blocks stay on a page when the theme changes; a self-hosted installation adds its own theme in code.
- [x] **Screens.** `PagesList`, `Builder`, `SalesPage`, `LeadMagnet`, `SettingsBrand` (domain, theme, contrast check). (`PagesList` and `Builder` shipped with the pages module.)
  - `SalesPage` shipped (ADR 0043): a page linked to a course or a product, with its live price and program.
  - `LeadMagnet` shipped (ADR 0044): a page with a form that gives a free product; the email series is Phase 4b.
  - `SettingsBrand` shipped: name, logo, colour with the contrast check, theme, default language. Developer's decisions: no "Font" field (the font belongs to the theme); the platform's address is shown only, an own domain is not part of it; more languages come with translations (Phase 7). The catalogue's photo, headline and tagline (ADR 0041) are set here too.

## Phase 4b — Funnels (weeks 39–50)

- [x] **Funnels module.** A funnel is a graph of steps: page, action, wait, condition, go-to. (The A/B split comes with "Analytics and A/B".)
  - Developer's decisions (ADR 0046): people enter with a purchase, a free claim or access to a chosen item, so nobody anonymous is followed; no own email series, only tags at the mailing service with the marketing consent; no webinar attendance, so the reference funnel's webinar is a sign-up page. No screens yet: a funnel is usable once the canvas editor ships.
- [x] **Canvas editor** (mockup `Funnel`, modeled on the MailerLite automation editor):
  - vertical flow, "+" between steps, Yes/No branches;
  - a settings panel for the selected step;
  - stats mode and zoom;
  - "Publish" validates every step and points to the incomplete ones.
  - Developer's decisions (ADR 0050): React Flow draws the canvas; steps are dragged onto a "+" or moved with "Przenieś"; the stats mode comes with "Analytics and A/B".
- [x] **Mailing integration.** Adapter with MailerLite and ActiveCampaign. Funnel events add tags at the provider. Webhooks.
  - Developer's decisions (ADR 0049): everyone with a marketing consent goes to the service, with the email and name only; unsubscribing works both ways; a deleted account is deleted there too; a funnel can ask whether a person has a tag. Not yet checked on live accounts.
- [x] **More funnel steps.** Give access, personal coupon, course progress, "wait until", remove a tag.
  - Developer's decisions (ADR 0053): trial access is not "having" a course; every code is one person's and works once, shown in the student area and sent to the mailing service with the marketing consent; an offer can name a course or product without a sales page.
- [x] **Messages, alerts and more ways in.** Tell the student, tell the team, wait until a date, move to another funnel; the rules "spent at least" and "was away"; funnels opened by several items, a completed course or the marketing consent.
  - Developer's decisions (ADR 0054): a message always shows in the student area, and goes by email only with the marketing consent, at most once in 24 hours from all funnels, with a link that withdraws the consent; the team gets the first alert at once and the next ones together every 15 minutes. No webinars, quizzes, bookings or email series in funnels.
- [ ] **Analytics and A/B.**
  - Conversion per step. A/B tests: traffic split, minimum 100 visits per variant, automatic winner.
  - Open item: cookie consent / ePrivacy for A/B and step tracking, to check with a lawyer.
- [x] **Screens.** `FunnelsList`, `Funnel`.

## Phase 5 — Quizzes, certificates, bookings (weeks 51–57)

- [x] **Quizzes.** Question types single, multi, true/false and open. Question pool, attempts, time limit, pass threshold. Open answers are graded by hand.
  - Developer's decisions (ADR 0055): a quiz is an item of the program, completed only by passing; correct answers show after passing or after the last attempt; an open answer is passed, partly passed or failed, and holds the result back only while it can change it; the creator can give one more attempt. `QuizEditor`, `StudentQuiz`, `Grading` and `EmailGraded` are done for quizzes.
- [x] **Assignments.** File, recording or text submissions. Grading with points and feedback, "needs changes" with attempts.
  - Developer's decisions (ADR 0056): an item of the program, completed only by passing; recording in the browser with the camera or the microphone, up to 10 minutes; only points are typed and the threshold decides; late work is accepted and marked; the team gets an email about new work at most hourly, also for quizzes with open answers. `AssignmentEditor`, `StudentAssignment`, `Grading` and `EmailGraded` are done for assignments.
- [x] **Certificates.** Templates, numbering `PREFIX-YYYY-NNNNNN`, QR code, a public verification page (valid / revoked / expired / not found) and revocation.
  - Developer's decisions (ADR 0057): issued for completing the whole program, by itself or by hand, and switched on only in the course's tab; those who completed it before wait for the creator's click; a certificate waits for a name the account does not have; the PDF is made on download; the link shows the whole name, the number only initials; deleted with the account. `CertificateEditor`, `CertificatesIssued`, `StudentCertificate`, `CertificateVerify` and `EmailCertificate` are done.
- [x] **Bookings.**
  - Availability, meeting types, buffers, notice period and cancellation policy.
  - Google Calendar busy-time sync, Meet and Zoom links. Paid bookings go through checkout.
  - Consultation packages as products (X meetings 1:1, moved from PLAN 3 products, ADR 0032).
  - No health data.
  - Developer's decisions (ADR 0058): one calendar for all meeting types; a paid meeting is its own order with the time held for 15 minutes; a free one needs a sign-in or a click in an email; packages are a product without an expiry; changes in time give everything back, later ones nothing; two pull requests. `Bookings`, `Availability`, `BookingPage`, `StudentBookings` and `EmailBooking` are done. Google is an app of the installation and Zoom an app of the creator; when one of them does not answer, the booking goes through and the link follows (ADR 0059).
- [x] **Creator screens.** `AssignmentEditor`, `QuizEditor`, `Grading`, `CertificateEditor`, `CertificatesIssued`, `Bookings`, `Availability`.
- [x] **Student and public screens.** `StudentQuiz`, `StudentAssignment`, `StudentCertificate`, `StudentBookings`, `BookingPage`, `CertificateVerify`. Emails `EmailBooking`, `EmailGraded`, `EmailCertificate`.

## Phase 6 — Community (weeks 58–63)

- [ ] **Community module.**
  - Access types: course-linked, paid (subscription) or private.
  - Subscription products (moved from PLAN 3 products, ADR 0032): monthly or yearly, an optional trial, access while active or past due, cancellation at the end of the period.
  - Posts and comments, link policy, pre-approval option, banned words.
  - Reports and a moderation queue.
- [ ] **Screens.** `Communities`, `CommunitySettings` (Settings / Moderation tabs), `Community`.

## Phase 7 — Completion → public launch (weeks 64–72)

- [ ] **Content translation.** Per-entity translation tables, with a translation editor (`Translations`). A language cannot be published while required fields are missing.
- [ ] **Public API and webhooks.** Versioned REST API, API keys, webhooks with signatures (`SettingsIntegrations`).
- [ ] **Team.** Basic roles (`SettingsTeam`). Advanced roles and audit are commercial features outside this repository; leave extension points for them. Invitations ask the usage limits extension point for a `seat`, and Better Auth's default caps (100 members, 100 pending invitations per organization) are set for the open-source app (ADR 0018).
- [ ] **Data export.** Full ZIP (JSON + CSV + files). Import to another self-hosted instance.
- [ ] **Self-host package.** Docker images, `docker compose` file, docs, an upgrade path, and no Cloud-only services required. Ship third-party licence notices, including the LGPL-3.0 notice for libvips (used by sharp).
- [ ] **Video extras** (from 2.2, ADR 0025): the Cloudflare Stream adapter (the creator's own account), captions, moving existing videos when the provider changes, and a clean-up of uploads that were never finished.
- [ ] **Release checks.** Full security review, accessibility review (WCAG 2.2 AA), load test of video and checkout paths.

---

## Open items (resolve before the phase that needs them)

- Bunny library per tenant vs shared. Settled in 2.2: one library per platform (ADR 0025).
- Puck per-device controls feasibility. Settled in 1.9.
- **Legal:**
  - CLA text (blocks the first external contribution);
  - A/B tests and cookie consent;
  - health data requirements before supporting health-related professions (psychologists, therapists);
  - unregistered activity (private sellers): the revenue limit, what a receipt must contain, and selling digital services to consumers in other EU countries (OSS). Check with an accountant before Phase 3.

## How to use this plan with Claude Code

1. **Pick the next unchecked item.** Ask for a plan with the item text and the mockup names, e.g. "1.2 Auth: Login, Register, ForgotPassword, NewPassword per docs/mockups".
2. **Get the plan approved** by the developer. No implementation before explicit approval.
3. **Implement it** test-first. Follow the validation rules defined in each mockup's script (the `CFG.fields` object inside the `.dc.html` file).
4. **Add Playwright e2e tests and manual test cases** (`docs/test-cases/<item>.md`) for the change, in the same PR.
5. **Before merging,** run `/code-review`, plus `/security-review` where `CLAUDE.md` requires it, and check that the docs match the change.
6. **Tick the item** in this file and add an entry to `docs/phases/phase-<N>.md`, both within the same PR.
