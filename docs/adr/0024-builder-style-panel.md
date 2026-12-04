# 0024 — Builder style panel and an accessible editor

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

PLAN 1.10 stage B3 builds the style panel of the page builder on ADR 0020's model (five devices, states, one compiled stylesheet). During B2 the developer asked to set almost every CSS property, transitions included, per device. During B3 the developer asked for:

- a box model drawn as the browser's developer tools draw it;
- a colour chosen in one row, without a field for HEX;
- a table edited with a "−" in a column's or row's corner and a "+" on the edge between two columns or rows, instead of a toolbar.

ADR 0019 left conditions on the editor itself before the builder ships: inserting and moving blocks without dragging, and Puck's accessibility findings. This ADR extends ADR 0020 (the groups it left to B3) and ADR 0022 (the table's editing); it changes neither decision.

## Decision

**Properties.** About 60 properties, in groups:

| Group          | Properties                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Layout         | display (inline flex and grid too), direction, wrapping, justify, align items and content, gap (rows and columns apart), grid columns and rows                        |
| In a container | flex grow, shrink and basis, align and justify self, order, column and row span                                                                                       |
| Spacing        | margin (`auto`, negative), border width, padding: the box model                                                                                                       |
| Size           | width, height, their minimum and maximum (`auto`, `none`), aspect ratio, overflow on each axis                                                                        |
| Position       | position (`fixed` and `sticky` too), offsets (`auto`), z-index from −10 to 100                                                                                        |
| Typography     | font (the theme's sans and mono, the system's, a serif), size, weight, style, line height, letter spacing, alignment, case, decoration, white space, wrapping, colour |
| Background     | colour, a linear or radial gradient of two to five colours                                                                                                            |
| Border         | style, colour, the four corners' radius, outline (width, style, colour, offset)                                                                                       |
| Effects        | opacity, up to four box and text shadows, filters and backdrop filters, blend mode, cursor                                                                            |
| Transforms     | translate, rotate, scale and skew on each axis, in a fixed order; the origin                                                                                          |
| Transitions    | up to four: what changes, duration, easing, delay                                                                                                                     |

- **Value grammars (`lib/page-styles/grammars.ts`).** Every value is a structured value with bounds, read by a zod schema and written by a formatter, as in ADR 0020.
  - No grammar takes text, a function or a URL: there are no background images (they wait for file storage), no cursor images and no `url()` filters.
  - A typed length (`12`, `1,5rem`, `auto`) is read by `parseLengthText` and stored as a structured value.
- **Motion.** A transition is written inside `@media (prefers-reduced-motion:no-preference)`, so a visitor who asked the system for less motion gets none (WCAG 2.3.3). That rule can sit inside a device's media query.
- **Size of the stylesheet.** At most 50,000 declarations for the whole page, next to ADR 0022's 10,000 rules for a table's parts. A block can carry about 80 per device and state, so a crafted page of 2000 blocks could otherwise write millions; a real page writes a few thousand.
- **z-index** stays between −10 and 100, so the platform's own layers (a cookie banner, a dialog) stay above a creator's blocks.
- **Copying styles** keeps every device and state. Pasting replaces the block's styles with the properties that block offers; the panel names the ones left out. The clipboard lives in the editor, not the system's clipboard.
- **A hidden keyboard focus** is warned about like low contrast: the focus look removes the outline and sets nothing else (WCAG 2.4.7).

**Panel.**

- **Tabs.** The mockup's tabs: Treść (content), Styl (styles and the state being edited) and Zaawansowane (the element and its name, a link's tab and `rel`, copying styles; B4 adds classes and CSS there). The tab stays while another block is selected. Puck's `fields` override gives each field by name, so no fork is needed.
- **Groups.** The groups open and close. A group's button shows how many values the block sets on this device and state.
- **Fields.** A field's first line holds its name, where its value comes from (own, inherited from a device, or the default, which is said only to screen readers) and "Restore" as an icon.
- **Box model.** The margin around the border around the padding around the content, each side typed or stepped with the arrow keys (Shift: by 10). Escape brings back the value from before the edit. A side not set shows the preview's computed value in grey; the content shows its size.
- **Colour.** A theme colour or "own colour" in a select, and the browser's colour picker beside it as the swatch. There is no field to type a colour, so a see-through colour (`#rrggbbaa`) can no longer be entered in the panel; a stored one stays valid and is written. While the picker moves, only the preview's stylesheet follows it (at most once a frame); the page changes once, when the picker closes, as one step to undo (the developer saw lag when every move changed the page).
- **Width.** The panel is 21rem wide on a large screen (Puck's `--puck-user-sidebar-right-width`).
- **Theme.** Puck's editor has a light look only, so the editor sets the light theme on the page while it is open; the preview keeps the visitor's theme.

**Table.** While the table is selected:

- a "−" in the top right corner of a column (its first cell) or a row (its last cell) removes it;
- a "+" in the middle of the edge between two columns or rows, and before the first and after the last, adds one there.
- The buttons show while the pointer is over the column or row, or near the edge. They stay in place, so the rest of an edge can still be dragged to size the column or row.
- The buttons are one toolbar: one stop for Tab, then the arrow keys, Home and End (a 10×10 table would otherwise give about 60 stops). A focused button shows itself; the focus stays on a button that is still there, and the result is announced.
- The preview's cells take no pointer events (Puck), so the pointer is followed on the preview's document.

**Inserting and moving without dragging (WCAG 2.1.1, 2.5.7).**

- **Inserting.** Enter on a block in the list inserts it. A "+" beside its name does the same for a pointer; it is hidden from assistive technology, because the list's item is already Puck's focusable control.
  - Where the block goes: into the selected container, at its end; after the selected block; or at the end of the page.
  - The new block is selected and announced.
- **Moving.** The selected block's action bar moves it up, down, out of its container (right after it) or into the container above (at its end). With these, every place can be reached. The focus stays on the moves and the new place is announced ("place 3 of 4").
- **Where the logic lives.** The places are computed in `lib/block-moves.ts` on Puck's zones (`root:default-zone`, `<id>:<slot>`).

**Puck's accessibility (ADR 0019's findings).** Puck 0.24 has no options for these, so `editor-a11y.tsx` sets attributes on its markup whenever Puck draws something new, and CSS covers the rest. This is a small fix in our code instead of patching the package.

- **Preview frame:** the frame gets a title.
- **Zoom:** the zoom select gets a name.
- **Loader:** the loader gets the role `status`.
- **Blocks:** in the preview, a block's wrapper is a draggable `group`, not a `button`. It holds links and text fields, and an empty block left the button nameless; dragging with the keyboard is unchanged.
- **In-place editors:** each in-place rich text editor is named after its block.
- **Action bars:** a block under the pointer gets Puck's see-through action bar too. It is hidden from reading and Tab; only the selected block's bar stays.
- **Contrast:** the list's category titles get the contrast text needs.
- **Test:** axe passes on the whole editor with a block selected, in the light and the dark theme (`e2e/page-builder-panel.spec.ts`).

## Alternatives considered

- **Free CSS text for each property:** that is the custom CSS of stage B4, with its own parser; structured values keep stored text out of the stylesheet.
- **Patching `@puckeditor/core` with `pnpm patch`:** heavier to keep across upgrades than a few attributes. ADR 0019 allows both, and the axe test fails if an upgrade changes Puck's markup.
- **A toolbar for the table (B2):** replaced at the developer's request; the corner and edge buttons sit where the change happens.
- **Move buttons in the panel instead of the action bar:** the action bar is where Puck's own block actions are, and its buttons are reached with Tab in the preview.

## Consequences

- The editor depends on Puck 0.24's markup in a few places: class name fragments (`ViewportControls-zoomSelect`, `_Loader_`, `DraggableComponent-actionsOverlay`, `Drawer-draggableBg`) and attributes (`data-puck-component`, `data-puck-drawer-item`). Upgrading Puck must pass both builder specs, which ADR 0019 already requires.
- Playwright finds a block in the preview by Puck's wrapper (`[data-puck-component]`), as a person's click lands on it.
- The pages module (Phase 4) validates styles with the same schemas and keeps values it does not know yet (ADR 0020).
- Public pages (Phase 4) keep the platform's own layers above `z-index: 100`, or put the page's content in its own stacking context (`isolation: isolate`), so a creator's fixed, see-through block cannot cover or catch clicks meant for them.
