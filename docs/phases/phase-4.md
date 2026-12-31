# Phase 4 — Builder and Theme SDK: development log

What was actually built in Phase 4 (`docs/PLAN.md`). One entry per finished item, newest last.

## 2026-12-04 — Pages module

- **Item:** Phase 4, "Pages module", with its screens `PagesList` and `Builder`. Developer's decisions while planning (ADR 0027):
  - the document code in a package;
  - autosave plus publishing with versions;
  - the image block now;
  - `Course` structured data with `SalesPage`;
  - addresses of up to three segments, some reserved;
  - `/dev/builder` kept as a sandbox.

  Later the developer decided that public serving waits for 2.3's host resolution; it was added once 2.3a (#33) was merged.

- **Change:** PR (this branch, `feat/4-pages-module`).
- **Built:**
  - `@openeduro/page-document` (`packages/page-document`):
    - the builder's document code moved from `apps/web/lib`: styles, custom CSS, classes, rich text, content checks, walk, outline, table edits;
    - `validateDocument` and `documentImages`/`withImageSizes`;
    - `richTextPlain`.
  - `@openeduro/pages` (`modules/pages`):
    - tables `page`, `page_version` and `page_image`, with RLS (generated migration `PageInit`);
    - pages from three templates in the platform's language, behind the usage gate;
    - the draft saved with its revision and checked;
    - publishing with a compiled stylesheet, keeping 20 versions; restoring a version into the draft; unpublishing;
    - addresses with reserved segments; deletion releasing the page's images;
    - search, the data export and the list of published pages.
  - `@openeduro/files`: the purpose `image` (JPEG, PNG, WebP, sizes from their headers), `readyImages`, `openImage`, `FileStorage.read`.
  - `apps/web`:
    - two root layouts: `(core)` for the app (with a catch-all 404) and `(site)` for built pages;
    - `PagesList` at `/admin/pages`: search, pages, new page / settings / deletion dialogs (a new page's address follows its name until one is typed), the empty, loading, error and limit states;
    - `Builder` at `/admin/pages/<id>/edit`: autosave, conflict between tabs, publish, unpublish, version history, preview, X;
    - the Image block and the sharing image (uploaded per page);
    - the root's SEO title, description, sharing image and noindex;
    - the preview at `/admin/pages/<id>/preview`; page images at `/media/<tenant>/<file>`;
    - `lib/page-seo.ts`: metadata, JSON-LD (with `FAQPage`), sitemap and robots;
    - server actions up to 2 MB; messages in PL and EN.
    - public pages on the platform's address: `proxy.ts` rewrites `<address>.<PLATFORM_DOMAIN>/<path>` (outside the app's own paths) to `app/(site)/%5Fsite`, which renders the published version with its metadata and JSON-LD, `sitemap.xml`, `robots.txt` and a 404 in the platform's document (`lib/site-routing.ts`, `lib/site.ts`);
    - 2.3a's routes (`app/learn`, the course students) moved into `(core)` with the merge of main.
    - asked by the developer after the first build: the new page's address follows its name until the creator types another (`pagePathFromName` in the module's rules, `newPageName`), as a new course's does; a page's settings keep its address when its name changes, so its links keep working.
  - ADR 0027; CLAUDE.md lists the package.
- **Tests:**
  - `packages/page-document`: `document.test.ts`, `rich-text.test.ts` (`richTextPlain`).
  - `modules/pages/test`: rules, templates, the module's functions (drafts, conflicts, images, publishing, versions, deletion, list, search, export, isolation of all three tables).
  - `modules/files/test`: JPEG and WebP sizes, the image purpose, `openImage`, `readyImages`.
  - `apps/web/lib`: `page-forms.test.ts`, `page-seo.test.ts`, `site-routing.test.ts`; `page-builder/sample-page.test.ts` (the sandbox's page passes the save check).
  - E2E: `apps/web/e2e/pages.spec.ts`:
    - the list with its dialogs and field errors, the address built from the name, search;
    - autosave, publishing, versions, unpublishing;
    - two tabs in conflict;
    - an image uploaded, the preview (`lang`, `noindex`, the image's size and alt) and the image's response headers;
    - axe on the list, the dialog and the preview;
    - the public page on the platform's address: title, description, canonical, Open Graph, `lang`, JSON-LD with the FAQ, no editor code, axe; the sitemap and robots rules; the internal segment refused; 404 once unpublished.
  - The existing builder specs still pass on `/dev/builder`.

  The unit and module tests were written first and seen failing; the e2e spec after the screens.
  - Manual: `docs/test-cases/4-pages.md` TC-4-PAGES-01 … 09.

- **Review** (`security-reviewer`, `typescript-reviewer`); no critical or high security findings.
  - **Fixed:**
    - security, medium: a page's address was normalized with a regular expression that is quadratic on a long run of slashes, on server action input bounded only by the request size (about 4 s for 100,000 slashes). Normalizing is now linear, reads at most 1000 characters, and the actions refuse longer names and addresses;
    - images of more than 50 million pixels (within the side limit) are refused; the image action completes only an image's upload;
    - closing the builder or opening its preview no longer goes ahead with changes that failed to save;
    - a save whose answer was lost no longer ends in a false conflict: the server's draft is compared first;
    - a change made while publishing shows as "changes not published"; reloading on purpose (a conflict, a restored version) no longer asks to leave; publishing an unchanged draft again makes no new version.
  - `/code-review`:
    - a logo SVG was scanned only in its first megabyte after the image change: a logo is read whole again (security, high: a script past 1 MB passed);
    - pages were missing from the panel search;
    - a phone photo's sides ignored its EXIF orientation;
    - a refused draft (`invalid-document`) left the builder retrying forever: it now says why and lets X leave;
    - status after publishing is decided by the published revision;
    - a name of letters that decompose (Hangul) overflowed the search column;
    - an image completed but not attached was left ready and unowned: both happen in one transaction;
    - the document's limit is counted in UTF-8 bytes.
  - The public route (`security-reviewer`):
    - the internal segment was reachable as `/%5Fsite/…`: it is decoded before the check, on every host;
    - without `PLATFORM_DOMAIN` (one domain), no host served pages: the app's own host serves them then;
    - the sitemap and robots routes were rendered when the app was built (and failed without production settings): they are dynamic, and the request is read first.
  - **Accepted (ADR 0027):** page images stay cached for a year, even after their page is deleted; the media route has no rate limit of its own; members who are not owners or admins can open the builder and the preview; public pages have no cache of their own yet.
- **Deviations:**
  - From the mockups:
    - no "Motyw" or "Wejścia (30 dni)" columns (Theme SDK, analytics in 4b);
    - Puck's own top bar keeps the page's name and address, with the mockup's actions in it and X at its end;
    - "Historia wersji" and "Wycofaj publikację" added.
  - The `alt` text is a plain field; editing text in the builder's e2e uses the panel's field (editing in place is covered by the sandbox's spec).
- **Follow-ups:**
  - Theme SDK: the blocks and the editor move from `apps/web/page-builder`.
  - Images: `srcset`; a clean-up of uploads never saved; a Content Security Policy for public pages.
  - `SalesPage`: JSON-LD `Course`.
  - After merging: run `pnpm db:migrate` (new tables), then restart `pnpm dev`.

## 2026-12-30 — Theme SDK

- **Item:** Phase 4, "Theme SDK". Developer's decisions D1–D8 in ADR 0040.
- **Change:** PR #55 (`feat/4-theme-sdk`).
- **Built:**
  - `@openeduro/theme-sdk` (`packages/theme-sdk`):
    - the builder moved from `apps/web/page-builder`, in a commit of its own without a change of behaviour; it depends on no module (the lessons' lists went to `@openeduro/page-document/lesson`, the image rules are passed in);
    - `defineTheme` with version and contrast checks, the themes Default, Warm and Minimal, `themeCss` with the brand colour;
    - blocks a theme brings, registered for every installed theme; the first is Warm's callout.
  - `@openeduro/pages`: the table `page_theme` with RLS (migration `PageTheme`), `getPageTheme`, `savePageTheme`; drafts are checked with the themes' blocks.
  - `apps/web`: the theme on public pages, in the preview and in the builder (its swatches and contrast warning too); the dialog "Motyw" in `PagesList`; the theme in the data export. Public pages are light only.
  - `@openeduro/design-tokens`: the shades of a brand colour, moved from `apps/web/lib/brand.ts` and shared with the student area.
- **Tests:** `theme.test.ts`, `theme-blocks.test.ts`, the theme cases in `modules/pages/test/pages.test.ts`; e2e `page-themes.spec.ts`; manual `docs/test-cases/4-theme-sdk.md` TC-4-THEME-01 … 03.
- **Review** (`security-reviewer`); no critical or high findings. Fixed: the i18n lint rule covers `packages/theme-sdk`; a theme block has a base look in the editor, so changing one side of its padding keeps the others; a first block's margin stays inside the page's background; `defineTheme` refuses dark themes and plain text unreadable on the accent colour; a theme block's text counts in FAQ structured data; a missing effect dependency.
- **Deviations from the plan:** the lessons' block list is shared through `@openeduro/page-document` rather than passed as a parameter, because the courses module checks documents with it too. Theme fonts are ones every visitor has; none is loaded.
- **Follow-ups:**
  - `SettingsBrand` takes over the choice of theme; a page header and footer; the column "Motyw" of the `PagesList` mockup is not needed with one theme for a platform.
  - A theme's block has text fields only: no nested blocks or images yet.
  - After merging: `pnpm db:migrate` (a new table), then restart `pnpm dev`.

## 2026-12-30 — Brand settings

- **Item:** Phase 4, "Screens": `SettingsBrand`.
- **Built:**
  - `/admin/settings/brand`, the first settings section, for owners and admins: name, logo, colour with a preview and its contrast, theme, address (shown only) and default language. The logo and colour fields are those of onboarding's step "Marka".
  - The colour, theme and language are saved in one transaction; the name goes last, because Better Auth keeps it outside that transaction. When only the name fails, the screen says so.
  - The dialog "Motyw" in `PagesList` became a link here; the dashboard's brand task leads here, and `/admin/onboarding?step=brand` no longer opens on its own.
- **Tests:** `brandSettingsErrors` in `onboarding-forms.test.ts`; e2e `settings-brand.spec.ts`, `page-themes.spec.ts` and the saving on the empty installation in `fresh-install/onboarding.spec.ts`, because specs running at the same time read the demo platform's name. Manual: `docs/test-cases/4-settings-brand.md` TC-4-BRAND-01 … 05.
- **Deviations from the mockup:** no "Font" field (the font belongs to the theme); no own domain; the language is only the default one.
- **Deviation from the plan:** the default language does not change the student area, which follows the student's own choice or browser; the screen's hint says what it does change (templates of new pages, `lang` of all pages).
- **Review** (`security-reviewer`); no security findings. Fixed: saving another field gave a default colour to a platform that never chose one; "Anuluj" or an edit during a save left the form out of step with what was saved.
- **Not tested automatically:** a platform without a colour, a member who is neither owner nor admin (no such member can be added in the panel yet), and a failure of the name alone.
- **Follow-ups:** an own domain; the list of languages with translations (Phase 7); the logo in emails.

## 2026-12-30 — The catalogue's header

- **Item:** the photo and headline of mockup `Storefront`, left for `SettingsBrand` by ADR 0041 (D3).
- **Built:**
  - `organization_profile`: photo, headline and tagline (migration `OrganizationCatalogue`), `setCataloguePhoto`, `saveCatalogueText`; they are in the data export with the profile.
  - The card "Katalog" in the brand settings. The photo is uploaded like a cover and saved at once; the texts are saved with the form.
  - `/courses`: the header, the description and the Open Graph image.
- **Developer's decisions:** the tagline is typed, not taken from the account; up to 100 and 160 characters; no cropping tool; the browser tab's title stays; only the catalogue shows them.
- **Tests:** `modules/organization/test/catalogue.test.ts`, `onboarding-forms.test.ts`; e2e in `fresh-install/onboarding.spec.ts`; manual TC-4-BRAND-06.
- **Review** (`security-reviewer`); one low finding, fixed: two photo (or logo) changes at once could leave an unused public image; they now run one after another.
- **After merging:** `pnpm db:migrate` (new columns), then restart `pnpm dev`.

## 2026-12-30 — Sales page

- **Item:** Phase 4, "Screens": `SalesPage`. Developer's decisions D1–D7 in ADR 0043.
- **Built:**
  - `@openeduro/pages`: what a page sells (`item_kind`, `item_id`, one page per item; migration `PageItem`), `listItemPages`; the sales template starts with the item's title, program and purchase.
  - `@openeduro/page-document`, `@openeduro/theme-sdk`: the blocks "Cena i zakup" and "Program", for pages only.
  - `@openeduro/app`: `createPlatformPage`, `updatePlatformPage`, `pageOffer`, `salesPagePath`, `sitemapPages`; the catalogue's cards lead to sales pages.
  - `apps/web`: the field "Kurs lub produkt", the redirects from `/courses/<address>` and `/products/<address>`, the item's data in the public page, preview and builder, structured data and the sharing image.
- **Tests:** `modules/pages/test/sales-page.test.ts`, `packages/app/test/sales-pages.test.ts`, `offer-render.test.ts`, `offer-view.test.ts`, the cases in `page-forms.test.ts` and `page-seo.test.ts`; e2e `sales-page.spec.ts`; manual `docs/test-cases/4-sales-page.md` TC-4-SALES-01 … 04.
- **Deviations from the mockup:** "Dla kogo jest ten kurs" is the template's "Co dostajesz" list; the header's button leads to the price instead of repeating it; no consultation variant (D7).
- **Deviation from the plan:** the program and purchase are in the template only when a course or product is chosen, so a page without one has no empty sections.
- **Review** (`security-reviewer`); no critical or high findings. Fixed: the page of a draft or private item gave away the item's description and cover, and a draft's page was open to search engines; a page whose course was deleted could not be renamed; items were read more than once in a visit; offers past the limit showed nothing without a word.
- **Also fixed:** the builder's buttons were too tall on public pages, with their text at the top.
- **Follow-ups:** `LeadMagnet` (done, below).
- **After merging:** `pnpm db:migrate` (new columns), then restart `pnpm dev`.

## 2026-12-30 — Lead magnet page

- **Item:** Phase 4, "Screens": `LeadMagnet`, the last screen. Developer's decisions D1–D7 in ADR 0044.
- **Built:**
  - `@openeduro/theme-sdk`, `@openeduro/page-document`: the block "Formularz zapisu" (`SignUp`), for pages only; its form is the first client code of the builder's public pages and loads only with the block.
  - `@openeduro/pages`: the template "Zapis na darmowy materiał".
  - `apps/web`: `lib/free-claim.ts`, the cart's claim of a free product, now shared with the page's form; the form's texts and documents (`lib/sign-up-view.tsx`); the form in the public page, preview and builder; the dialog offers only products priced at 0 for this template.
- **Tests:** `sign-up-render.test.ts`, `sign-up-view.test.ts`, `legal.test.ts`, the cases in `templates.test.ts`, `page-forms.test.ts` and `catalog-list.test.ts`; e2e `lead-magnet.spec.ts` and the documents in `fresh-install/onboarding.spec.ts`; manual `docs/test-cases/4-lead-magnet.md` TC-4-LEAD-01 … 04.
- **Review** (`security-reviewer`); no critical or high findings. Fixed: the cart would have kept the shipped consent text where a platform has its own translation.
- **Known, from before:** for a product without the emailed confirmation, anyone can type someone else's address (ADR 0032); the limit per client is kept per process.
- **Follow-ups:** the email series after a sign-up (Phase 4b).

## 2026-12-30 — Funnels module (Phase 4b)

- **Item:** Phase 4b, "Funnels module". Developer's decisions D1–D8 in ADR 0046.
- **Built:**
  - `modules/funnels`: `funnel`, `funnel_version`, `funnel_run` (migration `FunnelsInit`); drafts, publishing with a list of what is unfinished, versions, pausing; the engine on the job queue (`funnels.run-due`, `funnels.resumed`); the usage gate's `funnel`.
  - `@openeduro/funnels/rules`: the funnel's schema, its problems and the time of a wait, without the database, for the editor.
  - `@openeduro/app`: `funnelServices` and `funnelEntryModule`, which tells funnels who got a course or product; a student's data and account deletion, and the platform's export, include funnels.
- **Tests:** `modules/funnels/test` (rules, engine on PostgreSQL), `packages/app/test/funnels.test.ts` (real modules, queue and worker), `student-account.test.ts`. No e2e or manual cases: there is no screen yet.
- **Deviation from PLAN:** the A/B split step comes with "Analytics and A/B".
- **Review** (`security-reviewer`); no critical or high findings. Fixed: a person whose account was deleted while they entered would have stayed in the funnel; entering was tried again for a minute only; a student added again to a course did not enter; the export did not name a person's version. Known limits are in ADR 0046.
- **Follow-ups:** `addTag` with the mailing integration; `FunnelsList` and the canvas editor, with panel search.
- **After merging:** `pnpm install`, `pnpm db:migrate` (new tables and job queues), then restart `pnpm dev`.

## 2026-12-31 — Mailing integration (Phase 4b)

- **Item:** Phase 4b, "Mailing integration". Developer's decisions D1–D8 in ADR 0049.
- **Built:**
  - `modules/mailing`: adapters for MailerLite and ActiveCampaign, the sealed connection, `mailing_connection` and `mailing_contact` (migration `MailingInit`), one sending job at a time per platform, signed webhooks, in-memory services for tests (`@openeduro/mailing/testing`).
  - `@openeduro/consents`: the event `consents.marketing-changed`; giving, confirming and withdrawing a consent take the event bus.
  - `@openeduro/funnels`: tags really go out, the condition "has the tag", and a person who waits for the service's answer.
  - `@openeduro/app`: `mailingServices`, `mailingFeedModule`; a student's data and account deletion include the mailing.
  - `apps/web`: the settings screen "Integracje" with "Mailing", `/api/webhooks/mailing/<platform>`.
- **Tests:** `modules/mailing/test` (both adapters, the synchronisation on PostgreSQL), the cases in `consents.test.ts`, `funnels.test.ts` and `student-account.test.ts`, `packages/app/test/mailing.test.ts` (real modules, queue and worker), `mailing-forms.test.ts`; e2e `mailing.spec.ts` on the stub `e2e/stubs/mailing.ts`; manual `docs/test-cases/4b-mailing.md` TC-4B-MAIL-01 … 05.
- **Deviations from the mockup:** "Brak" shows only while nothing is connected, and a connected service is left with "Rozłącz"; the test names the subscribers, not the groups; calendars and webhooks are later phases, so their sections are not shown.
- **Review** (`security-reviewer`); two high findings, fixed: a person subscribed just before a failure, or withdrawing while the service was disconnected, would have stayed subscribed. Also fixed: a change of the ActiveCampaign list left the old subscription; a refused deletion was not repeated; two transactions could have waited for each other; a new consent could have been withdrawn by an older answer.
- **Not checked yet:** live accounts of either service (list in ADR 0049).
- **After merging:** `pnpm install`, `pnpm db:migrate` (new tables and job queues), then restart `pnpm dev`. Local e2e runs need `MAILERLITE_API_URL` and `ACTIVECAMPAIGN_API_URL` (localhost); `local.sh` sets them.

## 2026-12-31 — Lint in four parts (tooling)

- **Why:** after the mailing module, the second part of `pnpm lint` needed more than its 8 GB of heap, so lint, and with it CI, failed on `main` without any lint error.
- **Changed:** `pnpm lint` runs `lint:apps`, `lint:modules`, `lint:packages` and `lint:rest` one after another, each in its own process. The files and the rules are the same; one part can be run on its own.
- **Measured:** the highest heap after a full garbage collection is 5.2 GB for the modules, 3.2 GB for the packages, 0.8 GB for the apps.
- **Follow-ups:** the modules' part grows with every module; split it again when it comes near 8 GB.

## 2026-12-31 — Funnel list and canvas editor (Phase 4b)

- **Item:** Phase 4b, "Canvas editor" and "Screens". Developer's decisions D1–D9 in ADR 0050.
- **Built:**
  - `@openeduro/funnels/edit`: the editor's changes to a funnel's tree and the templates, without the database; `duplicateFunnel`, the number of steps and people in `listFunnels`, funnels in the panel search. No migration.
  - `@openeduro/app`: `funnelChoices`, the items and pages a funnel can name.
  - `apps/web`: `/admin/funnels` and the full-screen editor `/admin/funnels/<id>/edit`, on `@xyflow/react` (new dependency, MIT); "Zapisano … temu" is now shared with the lesson editor (`lib/use-saved-text.ts`).
- **Tests:** `edit.test.ts`, the cases in `modules/funnels/test/funnels.test.ts` and `packages/app/test/funnels.test.ts`, `funnel-forms.test.ts`, `funnel-layout.test.ts`, `edit-history.test.ts`; e2e `funnels.spec.ts`; manual `docs/test-cases/4b-funnels.md` TC-4B-FUN-01 … 05.
- **Deviations from the mockups:** no statistics, conversion, traffic source or A/B test (with "Analytics and A/B"); no webinar, "clicked a link" or checkout settings, which the engine does not have; a step has no name of its own, its settings name it.
- **Review:** one high finding, fixed: a tag with a comma stopped saving, and "Opublikuj" would then have published the older draft. Also fixed: publishing a draft saved in another tab, a number left on screen after changing the unit, equal names of "+" buttons.
- **Follow-ups:** the statistics view; entries and conversion in the list.
- **After merging:** `pnpm install` (new dependency), then restart `pnpm dev`.

## 2026-12-31 — Fix: two people moving through one funnel at once (Phase 4b)

- **Problem:** the lock on a person's place in a funnel also locked the funnel and its version, which every other person's step shares. Two steps at the same moment could end in a deadlock; the database stopped one, and its job ran again after 30 seconds. Nobody lost their place.
- **Changed:** `holdRun` in `modules/funnels/src/runs.ts` locks the person's row only. A pause, publishing and deletion still wait for steps under way, through the shared lock on the funnel.
- **Tests:** a case in `modules/funnels/test/funnels.test.ts`: a person moves on while another's transaction is still open. Nothing a browser can observe, so no e2e or manual case.

## 2026-12-31 — More funnel steps (Phase 4b)

- **Item:** Phase 4b, "More funnel steps". Developer's decisions D1–D8 in ADR 0053, and the developer's addition: the page step can name a course or product directly.
- **Built:**
  - `@openeduro/enrolments`: trial access (the source `trial`), the event `enrolments.lesson-completed`, what a person learned in a course.
  - `@openeduro/coupons`: codes of one person (`coupon.user_id`, migration `PersonalCoupon`); the list is filtered and paged in the database.
  - `@openeduro/mailing`: removing tags and two contact fields in both adapters (migration `ContactFields`).
  - `@openeduro/funnels`: the steps `access`, `coupon`, `until` and `untag`, the rules `course-progress` and `lesson-done`, an item in the page step, the template "completed a course → the next one with a coupon".
  - `@openeduro/app`: the funnels' services for all of these; `studentCoupons`; a student's data and account deletion include their codes.
  - `apps/web`: the forms of the new steps and a grouped "+" menu, "Twoje kupony" on the student's home, the end of an access on the course's card, `?coupon=` in the cart, the tab "Z lejków" in Kupony. `Menu` in `@openeduro/ui` takes groups.
- **Tests:** `trial.test.ts`, `personal.test.ts`, `student-coupons.test.ts`, the cases in the learning, mailing, funnels, app, cart, coupon and layout tests; e2e `funnels.spec.ts` (a student gets a trial and a code and uses it in the cart); manual `docs/test-cases/4b-funnels.md` TC-4B-FUN-06 … 08.
- **Review** (security and React); fixed: an amount above the coupons' limit stopped the editor's saving without an error at the field; a waiting code was lost with a free cart or a failed answer; a refused contact field dropped the person's tags.
- **Not checked yet:** the contact fields and removing a tag on live MailerLite and ActiveCampaign accounts.
- **After merging:** `pnpm install`, `pnpm db:migrate` (two migrations and a new job queue), then restart `pnpm dev`.

## 2026-12-31 — Messages, alerts and more ways in (Phase 4b)

- **Item:** Phase 4b, "Messages, alerts and more ways in". Developer's decisions D1–D8 in ADR 0054, which changes ADR 0046, D5 and D7.
- **Built:**
  - `@openeduro/funnels`: the steps `notice`, `alert`, `date` and `move`, the rules `spent` and `inactive`, four kinds of entry; the tables `funnel_notice` and `funnel_alert`; the template "went quiet → a reminder". The migration `EntriesAndNotices` converts existing funnels, drafts and versions.
  - `@openeduro/email`: `noticeEmail`, `teamAlertsEmail`, a link in the footer and the `List-Unsubscribe` headers. `@openeduro/auth`: `sendToTeam`.
  - `@openeduro/app`: `funnelNoticeModule` sends both emails; a student's data and account deletion include their messages.
  - `apps/web`: the forms of the new steps and entries, messages on the student's home, `/learn/unsubscribe` and `/learn/api/unsubscribe`.
- **Tests:** the cases in the funnels, email, auth and app tests, `funnels-migration.test.ts` (funnels saved before), `funnel-forms.test.ts`, `funnel-layout.test.ts`; e2e `funnels.spec.ts` (a message, the move, the email and its link); manual `docs/test-cases/4b-funnels.md` TC-4B-FUN-09 … 12.
- **Review** (security and React); no critical or high security findings. Fixed: the unsubscribe page showed only "closed" while the platform waited for its deletion; a returning buyer was told at once that they had gone quiet; a funnel could move people to a draft, where they were lost; a very large batch of alerts was cut; closing a message lost the visible focus.
- **Not checked yet:** the unsubscribe button of real mail clients.
- **After merging:** `pnpm install`, `pnpm db:migrate` (a migration and new job queues), then restart `pnpm dev`.
