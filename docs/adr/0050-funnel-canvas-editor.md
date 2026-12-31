# 0050 — Funnel canvas editor

- Status: Accepted
- Date: 2026-12-31

## Context

PLAN Phase 4b asks for `FunnelsList` and the canvas editor of mockup `Funnel`: a vertical flow with "+" between steps, Yes/No branches, a settings panel and zoom. The funnels module (ADR 0046) keeps a funnel as steps that form a tree and refuses anything else. The mockup also shows statistics, A/B tests, webinars and checkout settings, which the engine does not have.

## Decision

The developer approved D1–D9 on 2026-12-31.

- **React Flow (D1).** `@xyflow/react` (MIT) pans, zooms and drags. Its small attribution stays visible: its authors ask that only subscribers of their Pro plan hide it, and only creators see it. Where a step stands is never stored: a small layout of our own (`apps/web/lib/funnel-layout.ts`) draws the tree from its steps.
- **Saving (D2).** Every change is saved by itself, as in the page builder, and a save from a stale editor is refused. "Zapisz" saves at once. "Opublikuj" is separate.
- **Changes are functions of the module.** Adding, moving, removing and changing a step live in `@openeduro/funnels/edit`, without the database. Each returns a tree the module accepts, or the same funnel when the change is not possible.
- **Adding (D3).** "+" adds a step at once and opens its settings. What followed goes on at the "yes" branch of a new condition. A jump only ends a branch, as nothing follows it.
- **Removing (D4).** The steps around a removed one are joined. For a condition with steps the creator chooses the branch that stays. A jump to a removed step loses its target and needs a new one.
- **Moving (D5).** A step is dragged onto a "+"; dropped elsewhere it goes back. A condition moves with both branches, never into itself; what it lands before goes on at the end of its "yes" branch, or of "no" when "yes" ends with a jump. "Przenieś" does the same without dragging, for the keyboard and phones (WCAG 2.5.7). The last 100 changes can be undone.
- **Templates (D6).** A new funnel is empty or starts as "free material → course". The creator chooses the items, pages and tags.
- **Preview (D7).** A page step links to the page's preview. The funnel itself is not simulated.
- **People inside (D8).** The list shows how many people go through each funnel, and deleting names the number. Publishing says that people inside finish the previous version.
- **Phones (D9).** Everything can be edited; the settings open under the canvas. A finger scrolls the canvas and does not drag steps.

## Alternatives considered

- **Our own canvas in HTML and SVG.** No dependency, but panning, pinching and dragging would be ours to write and keep working on every device.
- **A layout library (dagre, elkjs).** Made for any graph; a tree with nodes of one size needs a page of code.
- **Free positions of steps.** Creators could arrange the canvas, but positions would have to be stored and kept apart from each other.
- **"Zapisz krok" for each step, as in the mockup.** Two kinds of saving in one editor; the page builder already saves by itself.

## Consequences

- Statistics, entries, conversion and A/B tests wait for "Analytics and A/B". The entry is an item, not a visit to a page, so the mockup's traffic source is not shown.
- A field with a number out of range shows its error, while the draft holds the step as not filled in.
- The zoom goes from 25% to 150%, so that "Dopasuj" can show a long funnel.
- React Flow is loaded only by the editor's route.
