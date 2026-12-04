# 0026 — Builder classes and custom CSS

- **Status:** Accepted. Supersedes one condition of [ADR 0020](0020-page-styles.md): containment through `contain: paint` and a cap on `z-index` in custom CSS, replaced by `isolation: isolate` on the page.
- **Date:** 2026-12-04

## Context

PLAN 1.10 stage B4 is the last stage of the builder's style system: reusable classes, a block's own CSS and the page's global CSS. ADR 0020 already set the conditions for custom CSS:

- parsed, never filtered as text;
- allowlists;
- selectors rewritten in the syntax tree;
- containment;
- `url()` only from our storage;
- limits;
- one sanitizer everywhere.

The developer decided three open points:

- the parser is css-tree, with its CSS syntax data (`mdn-data`, CC0-1.0) added to the licence allowlist;
- a block's CSS is set per device, like every other style;
- the page is isolated with `isolation: isolate` instead of `contain: paint`.

## Decision

**Classes.**

- **Where they live.** A page keeps its classes in its root: `{ id, name, styles }`, with the same styles per device and state as a block (ADR 0020).
- **Blocks.** A block lists the ids of the classes it uses. A class compiles to `.oe-class-<id>`, and its id must match `[a-z0-9]{1,16}`, so only checked ids reach the HTML or the stylesheet.
- **Editing.**
  - On a block's "Zaawansowane" tab, a class is added, removed, or created from a name.
  - On "Styl", "Styl dla" switches between the element's own styles and one of its classes, and says how many elements have that class.
  - The page's settings rename a class or delete it, from the page and every block, after a confirmation that gives the count.
- **Limits:** 200 classes, names of 40 characters, 20 classes per block.

**Custom CSS (`lib/page-styles/custom-css.ts`).**

- **Parsing.** The text is parsed with css-tree, and the stylesheet is written again from the syntax tree only. Comments disappear. An escaped name (`\75rl(`, `\62 ehavior`) never matches an allowed one, so it is refused.
- **At-rules:** `@media`, `@supports` and `@container` are allowed, nested at most three deep. `@keyframes` is allowed, with its name prefixed by the block's or the page's namespace, and the animations that use it follow.
  - Everything else is refused, including `@import`, `@layer`, `@namespace`, `@charset`, `@property`, `@page` and `@font-face`.
- **Properties:** any property css-tree's data knows, except `behavior` and `-moz-binding`. A value must match the property's syntax, unless it uses `var()`. Custom properties are allowed and checked like any value.
- **Functions:** an allowlist of maths, colours, gradients, transforms, filters and timing functions.
  - `url()` is refused everywhere, as are `image-set`, `image`, `attr`, `element`, `cross-fade`, `paint` and `expression`. File storage (Phase 2) can later allow our own URLs, as ADR 0020 says.
- **Selectors, a block's CSS.**
  - `&` (or `:scope`) is the block, and any other selector is inside it.
  - The styled element must be the block or inside it: `& + p`, `& ~ p` and `&` inside `:is()` are refused.
  - The text may also be declarations alone, for the block itself.
- **Selectors, the page's CSS.**
  - Selectors are written inside `:where(.oe-page)`, which adds no specificity.
  - `html`, `body` and `:root` at the start are the page's root itself, written `.oe-page`, so they win over the blocks' base look; the root is no block.
  - A selector starting with a combinator is relative to the page: `> a` is allowed, `~ a` and `+ a` (the page's siblings, such as the platform's header) are refused.
- **Safety.** A written part that holds a `<` is refused (a string such as `"\3c/style\3e"` is decoded when written), so the raw-text `<style>` cannot end early.
- **Limits:**
  - 10,000 characters per block and device, 50,000 for the page;
  - 100 rules per block, 500 for the page;
  - 20 selectors per rule, 10 combinators per selector;
  - functional pseudo-classes nested at most two deep;
  - 50 problems: past them the text is refused whole, so a crafted text cannot keep the parser busy;
  - 100,000 characters of the blocks' own CSS read per page; past them the remaining blocks' CSS is not read (parsing is the costly part: a crafted page could otherwise carry 2000 blocks with 10,000 characters per device each).
  - Custom CSS counts towards the page's 50,000 declarations (ADR 0024) and is written whole or not at all.
- **Problems.** What is refused is listed under the field with its line ("Linia 2: właściwość „behavior” jest nieznana lub niedozwolona.") and never reaches the page.
- **One sanitizer, cached.** The same sanitizer runs in the editor's preview and on the server for the public page. Results are cached by their text and scope (500 entries, least recently used first), so the editor does not parse the same CSS again on every change; a draft's problems are checked without the cache.

**Order in the stylesheet**, from the weakest to the strongest:

1. the page's CSS;
2. per state and device, the page's classes, then the blocks' own styles, so a block's own value wins over its classes at equal specificity;
3. the blocks' own CSS, per device, in the devices' cascade order.

**Editing CSS.** A plain monospace field. The preview follows a 200 ms pause in typing through the editor's live preview (no change to the page in Puck), and the page changes once, when the field is left (the lesson of the colour picker in B3).

**Isolation.** The page's root (`.oe-page`) gets `isolation: isolate`. A creator's `z-index`, however high, then only orders things inside the page's own stacking context. The platform's interface outside the page (consent, legal links, sign-in) is positioned with a `z-index` of 1 or more (or in the top layer: a dialog, a popover), so it always paints above the whole page, even above a creator's fixed block over the window. Isolation does not clip a fixed block; a non-positioned platform element could still be covered, so the rule above is a condition for the public pages (Phase 4).

- This replaces ADR 0020's `contain: paint`, which would make `position: fixed` (allowed since B3) relative to the page instead of the window.
- It also replaces the cap on `z-index` in custom CSS, which isolation makes needless.

## Alternatives considered

- **postcss with postcss-selector-parser and postcss-value-parser (MIT, no new licence):** no syntax check of values per property, and our own list of properties to keep up to date.
- **lightningcss** (named in ADR 0020): MPL-2.0, outside the licence allowlist.
- **`contain: paint`:** breaks fixed blocks, as above.
- **One CSS text per block with `@media` written by hand:** the panel edits everything per device already; the creator still may use `@media` inside.
- **The system clipboard for classes or styles:** not needed within one page.

## Consequences

- **Dependencies.**
  - `css-tree` 3.2.1 (MIT) with `mdn-data` (CC0-1.0, added to `packages/config/licenses.js` with the developer's approval) and `source-map-js` (BSD-3-Clause).
  - About 57 KB gzip more in the editor, whose preview compiles in the browser. The public page compiles on the server and loads none of it (an e2e test checks).
- **Pages module (Phase 4).** It stores `classes` and `css` with the page, keeps the blocks' `classes` and `css`, and compiles through `compilePageCss`, so the same sanitizer guards every path.
- **File storage (Phase 2).** When it exists, `url()` can be allowed for its exact origin and path prefix, and self-hosted fonts through `@font-face` (ADR 0020).
- **Sharing classes.** Classes shared across pages (a site's design system) need the pages module and the Theme SDK (Phase 4).
- **Public pages (Phase 4).** Every platform element outside `.oe-page` is positioned with `z-index` 1 or more, or in the top layer. The pages module may sanitise custom CSS when a page is saved and keep the result, so a public render does not parse it again.
