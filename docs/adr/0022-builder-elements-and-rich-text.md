# 0022 — Builder elements, safe rich text and editing in place

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

PLAN 1.10 stage B2 gives the page builder the HTML elements a creator's page needs. It follows the audit after the Puck prototype (ADR 0019) and the style foundation (ADR 0020). Images, video, embeds and forms come with their modules.

The developer also asked whether values can be edited on the page itself rather than in the panel.

Puck's `richtext` field (tiptap) stores HTML as a string, and Puck does not sanitise it:

- when a field is declared as `richtext` in the configuration used by `Render`, Puck renders that string with `dangerouslySetInnerHTML`;
- in the editor, Puck shows the stored string as HTML until its in-place editor has loaded.

A stored page is creator content and untrusted (another member of the team may have written it), so both paths would be XSS holes.

## Decision

**Blocks.**

| Block              | Element                                                           | Notes                                                       |
| ------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| Container          | `section`, `article`, `aside`, `nav`, `header`, `footer` or `div` | Replaces Section, Columns and Group. A slot for any blocks. |
| Heading            | `h1`–`h6`                                                         | The level is separate from the size.                        |
| Text               | rich text                                                         |                                                             |
| Quote              | `figure` with `blockquote` and `figcaption`                       |                                                             |
| Definition list    | `dl`, `dt`, `dd`                                                  |                                                             |
| Divider            | `hr`                                                              |                                                             |
| Table              | `table`                                                           | Details below.                                              |
| Expandable section | `details`, `summary`                                              | Details below.                                              |
| Icon               | SVG                                                               | Details below.                                              |
| Button             | `a`                                                               | Details below.                                              |

- **Container.**
  - The tag comes from an allowlist; `main` is the page itself.
  - An optional name for screen readers (`aria-label`), only for `section`, `article`, `aside` and `nav`, where it names a landmark; the editor offers the field only there. A navigation needs one, and the editor says so.
  - Its layout comes from the styles: `display` block, flex or grid, plus the new layout properties `flexDirection`, `flexWrap`, `justifyContent`, `alignItems` and `gap`.
- **Table.**
  - A caption, a header row (`th scope="col"`) and a header column (`th scope="row"`).
  - Text cells, at most 200 rows of 20.
  - It sits in a box that scrolls sideways on a narrow screen. The box takes keyboard focus and is named by the caption.
- **Expandable section.** It works without JavaScript and is always open in the editor.
- **Icon.**
  - One of 42 Lucide icons, rendered as SVG on the server; a stored page names an icon and never carries SVG.
  - A decorative icon gets `aria-hidden`. A described one gets `role="img"` and its name.
- **Button.** It can open in a new tab, always with `rel="noopener noreferrer"`. It can be marked `nofollow`, `sponsored` or `ugc`.

**Rich text never reaches the HTML as HTML.**

- In the editor, Text and Quote use Puck's `richtext` field, edited in place in the preview. Headings, alignment and rules are turned off there, because they are blocks and styles of their own.
- The configuration used to render the public page (`renderConfig`) declares no `richtext` field, so Puck passes the stored string through unchanged. A test renders a page with a script in its rich text and fails if one is ever declared.
- The editor gets a copy of the page whose rich text already went through the allowlist (`editorSafeData`, with `sanitizeRichTextHtml`, the same allowlist written out as HTML).
- tiptap's links open in the same tab without `rel` (its default is a new tab with `nofollow`); the allowlist adds `noopener noreferrer` to a new tab.
- `renderRichText` (`apps/web/lib/rich-text.ts`) then works like this:
  - it parses the string with htmlparser2 (MIT);
  - it keeps `p`, `br`, `strong`, `em`, `u`, `s`, `code`, `a`, `ul`, `ol`, `li`, `blockquote` and `pre`, and maps `b` and `i` to `strong` and `em`;
  - it keeps only a link's address (through `safeHref`) and `target="_blank"` with `noopener noreferrer`;
  - it drops dangerous elements together with their content: scripts, styles, frames, media, SVG, MathML, forms, templates;
  - it unwraps any other element and keeps its text;
  - it nests as browsers parse: no block inside a paragraph or an inline element, list items only in lists, no link inside a link (React then renders it without changes or warnings);
  - it ignores comments, CDATA and doctypes;
  - it refuses a text over 100,000 characters and flattens nesting deeper than 64 levels into text, without recursion, so no nesting crashes the page;
  - it builds React elements, so nothing is set as HTML.
- It is shared: lesson bodies (PLAN 2.3) render through it and will extend the allowlist with headings and, once file storage exists, images.

**Editing in place.**

- Text shown on the page is edited in the preview (`contentEditable`): rich text, a heading, a button's label, an expandable section's title and a quote's source. The blocks accept Puck's in-place editor in the editor and always get plain text on the public page.
- The cells and caption of a table and the terms and descriptions of a definition list are edited in place too (Puck edits fields inside lists in place).
- Styles are edited in the panel. On-canvas handles for styles in general (dragging a padding, for example) are not part of Puck and are not built.

**A table edited on the page** (the developer's request during B2). In the editor only, `EditableTable` (`table-editor.tsx`) renders the same `TableBlock` as the public page, plus:

- while the table is selected, a toolbar under it (laid over what follows, so selecting moves nothing) that adds a row above or below, or a column before or after, the cell being edited, and removes its row or column (`lib/table-edit.ts`, pure functions with tests); the same buttons stay in place, so the keyboard focus stays, and each change is announced;
- handles on the columns' right edges and the rows' bottom edges (`role="separator"`), laid over the table rather than in its cells so they are not read as cell text, dragged with the main pointer button or moved with the arrow keys (Shift: by 10), Delete for an automatic size; the panel's "Szerokości kolumn" and "Wysokości wierszy" list one number per column or row, so nothing needs dragging (WCAG 2.5.7).

Changes go through Puck's store, so undo works: a drag, a held arrow key or a button press is one step, and a change that changes nothing is no step. The controls are Puck overlay portals, and they handle a click in the capture phase, as Puck's own in-place fields do: Puck selects blocks from native click listeners on their elements, so a click let through would select the block around the table.

Column widths (in %, 1–100) and row heights (in px, 16–1000) are styles (ADR 0020): per device and inherited like any other, stored by position (`columnWidths`, `rowHeights`), moved with their rows and columns on every device when one is added or removed. A device that sets them sets all of them, and an unset one is written as `auto`, so the stylesheet's cascade matches what the editor shows. They are the first properties that style a block's parts rather than the block: a property now gives rules, each on the block or on a part, with selectors built from fixed text and numbers only (`tr>:nth-child(n)`, and `[data-oe-row="n"]` on each row). This adds to ADR 0020's compiler and keeps its rule that only checked values reach the stylesheet. Sizes are kept in the normal look only, and a page writes at most 10,000 part rules, so a crafted page cannot grow the stylesheet much.

**Heading structure.** For the page and for a selected heading, the editor lists the headings in order. It warns about a page without an `h1`, more than one `h1`, and a skipped level going down (`h2` followed by `h4`). This is for search engines and screen readers, and it costs the public page nothing.

**One walk over the page.** `walkBlocks` and `mapBlocks` (`apps/web/lib/page-walk.ts`) visit the blocks and every list in their props. They stop after 2000 blocks, 20,000 list items of any kind (table rows too) and 32 levels, so big tables never push later blocks out of the stylesheet. The stylesheet compiler, the heading structure and the editor's cleaned copy share them.

## Measurements (production build, local server)

| What                            | Result                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Sample page stylesheet          | 2.4 KB, 533 B gzip                                                                        |
| Public page JavaScript          | 232 KB gzip, unchanged: no editor code and no HTML parser (an e2e test checks)            |
| Editor                          | 468 KB gzip JavaScript (437 KB after B1; htmlparser2, the icons and the new blocks)       |
| Lighthouse, mobile, public page | Accessibility 100, SEO 100, Best practices 96 (`favicon.ico` is missing in the whole app) |

## Alternatives considered

- **Puck's own rich text rendering:** stored HTML set as HTML, unsanitised.
- **DOMPurify:** needs a DOM on the server (jsdom or happy-dom), and still returns HTML to set as HTML.
- **sanitize-html:** bigger, and also returns HTML to set as HTML. Building React elements from an allowlist leaves nothing to set as HTML.
- **Storing tiptap's JSON instead of HTML:** Puck's field stores HTML. A field of our own would duplicate Puck's in-place editor.
- **Markdown:** a worse editing experience for creators, and HTML through a converter anyway.
- **Keeping Section, Columns and Group:** three blocks with overlapping jobs. One container with a tag and a layout covers them all and adds the landmarks.
- **Puck's `inline` components (no wrapper in the editor):** the children of a flex or grid container are wrapped in the editor, which only matters once children get their own size. That comes with the size group in B3.

## Consequences

- A Puck upgrade must keep `renderConfig` free of `richtext` fields; the guard test fails otherwise.
- The pages module (Phase 4) checks the page's structure on save, as ADR 0019 and 0020 say. Rich text is safe at render time whatever is stored.
- Inserting and moving blocks without dragging, and the other editor accessibility gaps of ADR 0019, remain B3's.
- FAQ structured data (JSON-LD `FAQPage`) for expandable sections comes with Phase 4's search engine work.
