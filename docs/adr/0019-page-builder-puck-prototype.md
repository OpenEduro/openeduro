# 0019 — Page builder: Puck with per-device fields (result of the PLAN 1.9 prototype)

- **Status:** Accepted. Rendering through inline custom properties and the rule against hiding content per device are superseded by [ADR 0020](0020-page-styles.md).
- **Date:** 2026-12-03

## Context

Phase 4 needs a page builder with per-device controls (mockup `Builder`): desktop, tablet and phone, where the desktop value is the base and the other devices inherit it until overridden. PLAN 1.9 asked a time-boxed prototype to prove this with custom fields in [Puck](https://puckeditor.com) (`@puckeditor/core`, MIT, React 19), with the content stored as JSON and rendered with `<Render>`. While planning, the developer added search engine requirements: semantic HTML, a page title and description from the stored page, no editor code on the public page, and measurements.

The prototype lives at `/dev/builder` (editor) and `/dev/builder/render` (the stored JSON rendered on the server), behind `ENABLE_UI_SHOWCASE=1` like `/dev/ui`. Nothing is saved: the pages module comes in Phase 4.

## Decision

**Phase 4 builds the page builder on Puck**, pinned to an exact version, with the per-device model below and the conditions under Consequences.

**Per-device values.**

- A value is `{ desktop, tablet?, mobile? }`. A missing device inherits: the phone inherits the tablet, the tablet inherits the desktop, as CSS media queries cascade. Breakpoints come from `docs/design-system.json`: tablet below 1024 px, phone below 768 px. The editor previews 1280, 768 and 390 px, as in the mockup.
- A custom Puck field (`ResponsiveField`) reads the preview width from Puck's state (`createUsePuck`), edits only that device and shows "Edytujesz: Tablet" and where an inherited value comes from. "Przywróć dziedziczenie" removes the override.
- The prototype covers the mockup's controls: font size, alignment, the four section paddings and the number of columns.

**Rendering.**

- Each block puts its values into inline custom properties (`--oe-font-size-d`, `-t`, `-m`), and one static stylesheet picks the device's value with media queries.
- All three devices are always written, already resolved. Custom properties are inherited by nested elements, so a block that left one out would show its parent's value.
- There is no JavaScript and no `<style>` element per block. The page works without JavaScript, has no layout shift, and serves the same HTML to every device.
- The server renders with `Render` from `@puckeditor/core/rsc`.
  - **Two configs.** `renderConfig` holds only rendering and the slot fields, which Puck needs to render nested blocks. `editorConfig` adds the fields, labels and defaults.
  - Importing the fields' client component into the render config made Next.js ship about 600 KB of editor code to the public page. The split removes it, and an e2e test fails if any editor code comes back.

**Untrusted content.** A stored page is creator content, so every value is checked before it reaches the HTML (`apps/web/lib/page-content.ts`, `responsive-values.ts`):

- only numbers within a range (font 8–200 px, padding 0–400 px, 1–4 whole columns) and the keywords `left`, `center` and `right` become CSS, never stored text;
- links allow `http(s)` (also to other sites), `mailto`, paths on the site and anchors. They refuse `javascript:`, `data:`, and paths that browsers read as another host (`//`, `/\`, also with a tab or line break inside, which browsers drop). A button without a valid address renders nothing on the public page;
- text renders as text, with its line breaks.

The values are checked, the page's structure is not yet. Puck's `Render` fails (a 500) on a slot that is not a list, on a block without `props`, or on a `type` such as `constructor`, which it finds on the plain components object. The pages module checks the structure when a page is saved and before it is rendered: known block types (own properties only), slots that are lists, ids, and a size limit.

**Search engines.**

- A heading's level (h1–h3) is separate from its size per device: the level is semantic, the size is visual.
- The page is a `<main>`, blocks render as `<section>`, and a button is a real `<a href>`.
- The page's title and description come from the root of the stored JSON. The title is used alone, without " · OpenEduro".
- Per-device controls change styles only, never content. Search engines index the mobile page, so the builder offers no "hide on phone" for content.

**Interface language.** Puck's own interface (73 texts) is translated through `web.builder.puck` in PL and EN. The texts are passed raw, because Puck fills in its own placeholders such as `{label}`.

## Measurements (production build, local server)

| What                                       | Result                                                                                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public page JavaScript                     | 232 KB gzip, the same as `/login` (235 KB): the builder adds none; it is the panel's root layout                                                          |
| Public page CSS                            | 7 KB gzip                                                                                                                                                 |
| Editor                                     | 399 KB gzip JavaScript, 22 KB gzip CSS                                                                                                                    |
| Lighthouse, mobile, public page            | Accessibility 100, SEO 100, Best practices 96 (`favicon.ico` is missing in the whole app)                                                                 |
| Performance, phone, Slow 4G, 4× slower CPU | LCP 639 ms (563 ms of it is the server's response), CLS 0                                                                                                 |
| axe on the editor (Puck's own interface)   | 5 kinds: preview iframe without a title, interactive blocks with links inside, a select without a name, targets under 24 px, a loader with forbidden ARIA |

## Alternatives considered

- **Another builder before Phase 4** (Craft.js, MIT; GrapesJS, BSD-3, which stores HTML and CSS rather than React data; or our own editor): Puck met the prototype's goals, and its gaps can be fixed through its extension points.
- **A `<style>` element per block, or a stylesheet compiled per page:** more HTML for the same result. A per-page stylesheet compiled at publish time stays an option if a Content Security Policy forbids inline style attributes.
- **Choosing the device in JavaScript** (`matchMedia`, or the user agent): the layout shifts after load, and different HTML per device looks like cloaking to search engines.
- **Hiding content per device:** search engines index the mobile page, so hidden desktop content could be lost.

## Consequences

- **Accessibility gaps in Puck 0.24 must be closed in Phase 4**, through Puck's `overrides` and its state actions (checked in its types), before the builder ships (CLAUDE.md invariant 12):
  - **Publish:** it is a `<span>` with a click handler, with no role and no keyboard access. The prototype already replaces it with a real button (`overrides.headerActions`, kept as one object so the button keeps its focus), and the dialog it opens returns the focus to it.
  - **Inserting a block:** it is possible only by dragging; Enter on a block in the list does nothing. Phase 4 adds an "insert" action (`drawerItem` override, `insert` action).
  - **Moving a block:** it is possible only by dragging. Phase 4 adds move up and down (`actionBar` override, `reorder` / `move` actions).
  - **Remaining axe findings:** the iframe title, the nested interactive blocks, the unnamed select, the small targets and the loader. Fix them through overrides, or report them upstream and patch them until they are fixed there.
- **Dependencies.**
  - `@puckeditor/core` is pinned exactly at 0.24.2. It is pre-1.0, so every upgrade must pass `e2e/page-builder.spec.ts`, which covers the custom fields, the viewport state and nested blocks.
  - Its dependency `@puckeditor/cli` is required at "latest", which is a canary build, and only its `bin` uses it. It is removed with a pnpm override.
  - Its runtime brings tiptap, dnd-kit, zustand, happy-dom and `@vercel/detect-agent`. The last one reads environment variables and makes Puck log a console warning when it runs under an AI coding agent.
  - All the licences are on our allowlist, no new licence type was added, and `pnpm audit --prod` finds nothing. happy-dom is not on the render path; it must never be given creator HTML.
- **Public pages get their own minimal root layout** in Phase 4. The 232 KB baseline and the panel's messages belong to the creator panel, not to a sales page. The page's `lang` comes from the page or the platform: Lighthouse saw `lang="en"` on Polish content, because it is taken from the visitor's language today.
- **The pages module validates the JSON on save** with the same rules as `lib/page-content` and `lib/responsive-values`, and moves the prototype's code there and into the Theme SDK. The colours in `builder.css` are the panel's tokens, standing in for a creator's theme.
- **A Content Security Policy**, when added, must allow inline style attributes on public pages, or the builder compiles a stylesheet per page at publish time.
