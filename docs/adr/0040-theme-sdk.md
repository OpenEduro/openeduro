# 0040 — Theme SDK and public themes

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

PLAN 4 "Theme SDK". Pages built in the builder use the panel's colours as a stand-in (ADR 0019, 0027) and ignore the creator's brand colour. The builder's code waits in `apps/web/page-builder` for this package. Themes have to be isolated from Core UI, carry version metadata and be able to add blocks; a hosted edition allows only official or verified code themes.

## Decision

The developer decided D1–D8.

**Package.** `@openeduro/theme-sdk` holds the theme contract, the official themes and the builder (blocks, editor, public render), moved without a change of behaviour. It depends on no business module: the lessons' lists (ADR 0031) live in `@openeduro/page-document/lesson`, and the app passes in how images are checked and uploaded.

**Contract.** `defineTheme()` takes an id, a version, the SDK version it was written for (`sdk`), light colour tokens, fonts, radii, spacing, shadows and blocks. It refuses a theme written for another major SDK version, an unknown or missing token, a value outside its grammar, and a text pair below 4.5:1 (WCAG 1.4.3).

**Themes (D1).** Default, Warm (primary `#C2410C`) and Minimal.

**One theme for a platform (D2),** kept by the pages module. A platform that chose none, or whose theme is no longer installed, gets Default.

**Brand colour (D3).** The platform's brand colour replaces the theme's primary colours, darkened until it reaches 4.5:1 on the theme's surfaces.

**Where it applies (D4).** Only pages built in the builder. The student area, the shop and lessons keep their look.

**Light only (D5).** Public pages no longer follow the visitor's dark mode: a creator designs and checks one look.

**How it applies.** A theme is a set of CSS variables on `.oe-page`, written when the page is served and never stored in a page's compiled stylesheet. Changing the theme changes published pages at once, without publishing them again. The creator's own colours stay.

**Blocks (D6).** A theme's block has the type `<theme>_<Name>` (block ids start with it and allow no `/`), text fields with labels in Polish and English, and a render. The first is Warm's `warm_Callout`. Blocks of every installed theme are registered, so a block stays and renders after the platform changes its theme, in the new theme's colours. The editor offers the blocks of the current theme only. Lessons take none (ADR 0031).

**Choosing it (D7).** In the settings screen `SettingsBrand`, for owners and admins; "Motyw" on the list of pages leads there. (Until that screen shipped, a dialog on the list.)

**Own themes (D8).** On a self-hosted installation a theme is a package added to the list of installed themes and built with the app. Nothing is uploaded or run from the panel.

## Alternatives considered

- **Compiling the theme into each published page:** no variables at run time, but every change of theme would publish every page again.
- **A theme for each page:** more freedom, but a site that does not hold together, and a choice to repeat for every page.
- **Removing a theme's blocks when the theme changes:** loses the creator's content.
- **Uploading themes in the panel:** runs unreviewed code on the server.

## Consequences

- The theme API is public from its first version: a breaking change needs a new major `SDK_VERSION`.
- A page that relied on dark mode is now light.
- After merging: `pnpm db:migrate` (a new table).
