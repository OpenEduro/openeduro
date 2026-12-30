# 4 — Theme SDK

Automated: `apps/web/e2e/page-themes.spec.ts`. Decisions: ADR 0040. Preconditions for all: signed in as the owner of a platform with a published page made from "Strona sprzedażowa" and a brand colour.

## TC-4-THEME-01 — Choosing a theme

**Mockup:** `SettingsBrand` ("Motyw publiczny"), `PagesList` ("Motyw")

**Steps:**

1. Strony → "Motyw" (opens Ustawienia → "Marka i wygląd"). Move through the themes with the arrow keys and listen with a screen reader.
2. Choose "Warm", save, and reload the published page in a private window.
3. Repeat with "Minimal" and "Default".

**Expected result:**

- (1) Each theme is read with its name and description; the colour dots are not read.
- (2) A cream background, serif headings and rounded buttons, without publishing again. Buttons have the brand colour.
- (3) Minimal: a pale teal background, straight corners, more space. Default: a light grey background. The panel, the student area and the shop never change.

## TC-4-THEME-02 — The builder in the theme

**Mockup:** `Builder`

**Steps:**

1. With "Warm" chosen, open a page in the builder and select a button; look at its colour in "Styl".
2. Give a text the colour "Obramowanie" on the theme's "Powierzchnia" background.
3. Insert "Wyróżnienie" from the category "Warm", fill it in and publish.
4. Choose "Minimal" and open the page and its builder again.

**Expected result:**

- (1) The preview and the swatches show the theme's colours.
- (2) The contrast warning uses the theme's colours.
- (3) The callout is on the page.
- (4) The callout stays, in Minimal's colours, and can be edited; the list of blocks no longer offers it.

## TC-4-THEME-03 — Dark mode and lessons

**Steps:**

1. Switch the system to dark mode and open a published page.
2. Open a lesson with content as a student, and its content editor.

**Expected result:**

- (1) The page stays light.
- (2) The lesson looks as before and its editor offers no theme blocks.
