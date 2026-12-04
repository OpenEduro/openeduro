# 0020 — Page styles: five devices, states and a compiled stylesheet

- **Status:** Accepted. Supersedes two decisions of [ADR 0019](0019-page-builder-puck-prototype.md): rendering through inline custom properties, and offering no way to hide content per device. Its custom CSS condition "Contained" (`contain: paint`, capped `z-index`) is superseded by [ADR 0026](0026-builder-classes-and-custom-css.md) (`isolation: isolate`).
- **Date:** 2026-12-03

## Context

After the Puck prototype (PLAN 1.9, ADR 0019), the developer asked for a builder with every HTML element that belongs in a page and free CSS editing and layout. The audit and the developer's decisions:

- The builder grows in `/dev` without saving (stage B1 to B4, PLAN 1.10). The pages module stays in Phase 4.
- **CSS:**
  - **A.** Structured controls for practically all of CSS.
  - **B.** The block's own custom CSS.
  - **C.** The page's global CSS.

  The developer chose all three.

- **Devices:** five fixed ones, from the breakpoints of `docs/design-system.json`.
- **States:** hover, focus and active.
- **Hiding per device:** allowed, with a warning.
- **Classes:** reusable styles come in stage B4.

ADR 0019's mechanism cannot carry this. Inline custom properties cannot express `:hover` or `:focus-visible`, and three variables per property for every property and device would bloat the HTML.

## Decision

**Devices.** Desktop (1024–1279 px) is the base. The others inherit like this:

| Device     | Range        | Inherits from |
| ---------- | ------------ | ------------- |
| Tablet     | 768–1023 px  | Desktop       |
| Phone      | below 768 px | Tablet        |
| Wide       | 1280–1535 px | Desktop       |
| Ultra-wide | 1536 px up   | Wide          |

This is the same cascade as the compiled media queries: `max-width` downwards, `min-width` upwards. The editor previews at 390, 768, 1024, 1280 and 1600 px. The mockup's single "Desktop · 1280 px i więcej" becomes Desktop plus Wide.

**States.** A block's look also has `hover`, `focus` and `active`, compiled to `:hover`, `:focus-visible` (the keyboard focus, not a mouse click) and `:active`. Focus and active are offered only for blocks that can be focused or pressed (the button); the others offer hover. A state without its own value falls back as the CSS does: active to hover (a press also hovers), then the normal look; focus and hover to the normal look.

**Model.**

- A block stores `styles: { [device]: { [state]: { property: value } } }` in the page's JSON.
- A registry (`apps/web/lib/page-styles/properties.ts`) gives each property its CSS name, a zod schema and a formatter.
- The value grammars (`values.ts`) are:
  - lengths: a number and a unit from a list, with a range per unit;
  - four sides;
  - colours: `#RGB`, `#RRGGBB` or `#RRGGBBAA`, or a theme colour written as `var(--…)`;
  - keywords;
  - whole numbers.
- Colours typed as `rgb()` or `hsl()` are stored as hex.
- B1 carries font size, alignment, padding, columns, text and background colour, and display (hiding). Stage B3 adds the other groups to the same registry.

**One stylesheet per page.** `compilePageCss` writes one rule per block, device and state, keyed by `[data-oe-id="…"]`. It goes state by state (normal, hover, focus, active), and within a state through the devices: the base, then `min-width` 1280 and 1536, then `max-width` 1023.98 and 767.98. State rules share a specificity, so a later state wins whatever device its rule comes from; a device-by-device order would let a phone's hover rule beat the desktop's active rule during a press.

- **Public page:** the page renders `<style href precedence>`, and React puts it in the document's head. The `href` is a hash of the stylesheet, because React keeps one stylesheet per `href` and would otherwise keep a changed or another page's styles.
- **Editor:** the editor compiles on every change into the preview iframe's head (`overrides.iframe`).
- **No JavaScript** runs on the public page, and nothing shifts after load.
- **No cascade layers.** The first plan put the rules in `@layer oe-blocks`. In the preview the stylesheet came before the panel's Tailwind layers, so Tailwind's reset won. Now the compiled rules are unlayered, so they win over any layered stylesheet whatever the order. The blocks' base look in `builder.css` uses `:where()`, which has no specificity, so a block's own value always wins over it.

**Untrusted content.**

- A stored page is untrusted, so only values its schema accepted, written by their formatter, become CSS.
- Block ids must match `^[A-Za-z0-9_-]{1,64}$`, or the block gets no styles.
- Only own properties are read, so `__proto__` is never read.
- At most 2000 items (blocks or anything else in a list) and 32 levels are walked, and a repeated block id gets no second set of rules.
- Tests check that no stored text, `<`, `@import` or `url(` reaches the stylesheet.

**In the editor:**

- A state switch above the fields applies to every style field.
- Each field shows where an inherited value comes from, and "Przywróć dziedziczenie" removes the override.
- A value the block does not set shows the block's base look (`BASE_LOOK`, the same values as `builder.css`); a partial edit, such as one side of the padding, starts from it.
- A number or colour left unreadable brings back the styles from before the edit, so a mistyped value changes nothing.
- The contrast of the block's text and background (its own values, else its base look) on that device and state is checked against 4.5:1 (WCAG 1.4.3), as a warning, in both the light and the dark theme, since theme colours differ between them. A background from an outer block is not known.
- Hiding a block on a device shows a warning that search engines read the phone version, so only decoration should be hidden there. This replaces ADR 0019's rule against hiding.

**Custom CSS (B4), decided now.** B is a block's own CSS, scoped to the block; C is the page's global CSS, scoped to the page's root, with `body` and `html` mapped to that root. Both must meet these conditions (security review of B1):

- **Parsed, never filtered as text.** A real CSS parser (such as css-tree or lightningcss) builds a syntax tree, and the stylesheet is written again from that tree only. Text filters are bypassed by escapes (`\75rl(`), comments and many `url()`-taking functions.
- **Allowlists:**
  - only allowed at-rules (`@media`, `@supports`; no `@import`, `@layer`, `@namespace`, `@charset`, `@property`);
  - only allowed properties;
  - custom properties and `var()` checked, so a `url()` cannot hide in them;
  - `<` refused after writing, as the result goes into a raw-text `<style>`.
- **Selectors rewritten in the tree,** not by string concatenation:
  - every selector of every list is prefixed, also inside `:is()`, `:where()`, `:has()`, `@media`, `@supports` and `@container`;
  - `:root`, `html`, `body` and `*` are mapped to the scope;
  - `@keyframes` and `@font-face` names get a per-page namespace.
- **Contained.** Page content is rendered in a container with `isolation: isolate` and `contain: paint`, and `position: fixed` and very high `z-index` values are refused or capped. Creator CSS then cannot cover or hide the platform's own interface (consent, legal links, sign-in) that shares the document.
- **`url()`:**
  - parsed with the WHATWG URL parser;
  - HTTPS only, with an exact origin and path prefix of our storage, and no scheme-less addresses;
  - fonts self-hosted, not loaded from a third party (a third-party font host learns visitors' addresses).
- **Limits** on size, rule count, nesting and selector complexity (`:has()` and `:is()` nesting), and a time budget for parsing.
- **One sanitizer everywhere.** The same sanitizer and compiler on the editor path and the public path. The preview iframe is same-origin, so it is not a security boundary.
- **Contrast** in custom CSS is the creator's responsibility, with a warning where it can be measured.

## Measurements (production build, local server)

| What                            | Result                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| Sample page stylesheet          | 1.6 KB, 437 B gzip, 30 rules                                                              |
| Public page JavaScript          | 232 KB gzip, the same as `/login`: still no editor code (an e2e test checks)              |
| Editor                          | 437 KB gzip JavaScript (399 KB in 1.9; zod and the style controls)                        |
| Lighthouse, mobile, public page | Accessibility 100, SEO 100, Best practices 96 (`favicon.ico` is missing in the whole app) |

## Alternatives considered

- **Keep inline custom properties:** they cannot express states, and the HTML grows with every property and device.
- **A `<style>` element per block:** more markup, and the same compilation anyway.
- **Atomic utility classes generated per value:** they dedupe well, but the class list then holds the styles. The per-block rules stay readable, and stage B4's classes bring reuse.
- **Rules in a cascade layer:** their effect depends on the order of stylesheets in the head, which the preview does not control (see above).
- **Three devices (the mockup) or breakpoints the creator defines:** five fixed ones match the design system and keep the model simple. Custom breakpoints can come later.

## Consequences

- Phase 4's pages module stores `styles` with the page and validates it with the same schemas (`sanitizeStyles`). The public layout renders the compiled stylesheet in the head. With a Content Security Policy it needs a nonce or a hash, which is simpler than ADR 0019's inline style attributes.
- Stage B3 adds the other property groups (layout, size, position, typography, background, border, effects) to the registry with their controls. The compiler and the model need no change for them.
- Stage B4's classes compile into the same stylesheet, which also makes pages that repeat a look smaller.
- The prototype's data changed shape. There are no saved pages yet, so only the sample page was migrated.
- The editor writes back styles it has sanitised. A value the editor does not know yet (a property of a later stage) is dropped the first time the block is edited; acceptable in the prototype, and the pages module must keep unknown values until a migration says otherwise.
- A button's styles apply to the link itself (so its hover and focus work), and it has no alignment of its own: it follows its parent's alignment until stage B3 brings layout (flex, margins).
