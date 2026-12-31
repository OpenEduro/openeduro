# Funnel list and canvas editor (PLAN Phase 4b, ADR 0050)

Automated counterpart: `apps/web/e2e/funnels.spec.ts`. Mockups: `FunnelsList`, `Funnel`.

## TC-4B-FUN-01 — Look of the list and the editor

**Preconditions:** you own a platform with a free product, a paid course and its published sales page.

1. Open Lejki without any funnel. → "Utwórz pierwszy lejek" with a button.
2. Create a funnel from "Darmowy materiał → kurs". → The editor fills the screen: X, name and save state on the left; undo, "Zapisz" and "Opublikuj" on the right; steps run from top to bottom with "+" between them, and the condition has a "Tak" and a "Nie" branch.
3. Select each step. → Its settings open on the right, and the step on the canvas says what you set.
4. Compare with the mockup in light and dark mode. → Same layout, without statistics and A/B tests.
5. Switch the panel to English. → No Polish text left, except what you typed.

## TC-4B-FUN-02 — Dragging and zooming

1. Drag a step slowly over the canvas. → The "+" where it can go turn blue, and the nearest one grows. Drop it there: it stays and the rest moves up. Drop it on an empty place: it goes back.
2. Drag a condition with steps on both branches above another step. → It moves with both branches, and that step follows at the end of "Tak".
3. Scroll with the wheel or two fingers, pinch or Ctrl/Cmd + wheel, and press "Dopasuj do ekranu". → The canvas scrolls and zooms smoothly, also with about 100 steps.
4. Press Ctrl/Cmd + Z several times, then Ctrl/Cmd + Shift + Z. → Changes go back and return. A word typed in a field goes back at once.

## TC-4B-FUN-03 — Keyboard and screen reader

1. With Tab only, go from X to the first step, open its settings, change them and close them. → The focus is always visible, a step outside the view is brought into it, and closing returns to the step.
2. Move a step with "Przenieś". → The screen reader says to choose a "+"; each "+" is named with the step before it and its branch. Escape cancels.
3. Publish an unfinished funnel. → The number of places to fix is read, the focus is on the first field, and its error is read with it.

## TC-4B-FUN-04 — A phone

1. Open the editor on a phone. → One finger scrolls the canvas, also when it starts on a step; two fingers zoom.
2. Select a step and change it. → The settings take the lower half and scroll on their own.
3. Move the step with "Przenieś". → It works as on a computer.

## TC-4B-FUN-05 — People inside

**Preconditions:** a published funnel that starts with the free product and waits a day.

1. As a student, claim the product. → Within a minute the list shows 1 person inside.
2. Change the funnel and publish it. → The message says that people inside finish the previous version.
3. Pause it, then claim the product as another student. → The number does not grow.
4. Delete the funnel. → The dialog says that 1 person is inside and goes no further.
