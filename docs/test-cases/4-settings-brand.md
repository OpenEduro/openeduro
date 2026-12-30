# 4 — Brand settings

Automated: `apps/web/e2e/settings-brand.spec.ts`, `page-themes.spec.ts`, and the saving in `fresh-install/onboarding.spec.ts`. **Mockup:** `SettingsBrand`. Preconditions for all: signed in as the owner of a platform with a published page.

## TC-4-BRAND-01 — Changing the brand

**Steps:**

1. Ustawienia → "Marka i wygląd". Type a new name and pick another ready colour; watch the preview and the themes' dots.
2. Choose another theme and press "Zapisz zmiany".
3. Open the published page, the student area and the shop in a private window.

**Expected result:**

- (1) The preview shows the name and colour at once; nothing is saved yet.
- (2) "✓ Zapisano zmiany" next to the button, read by a screen reader.
- (3) The page has the theme and colour, the student area and the shop the name and colour. The panel's colours do not change.

## TC-4-BRAND-02 — Mistakes

**Steps:**

1. Clear the name, type the colour `#FFFF00`, save.
2. Correct the name only; then press "Anuluj".

**Expected result:**

- (1) Errors under both fields, the focus in the name. The colour's error gives its contrast.
- (2) The name's error disappears while typing; "Anuluj" gives back the saved values.

## TC-4-BRAND-03 — Logo

**Steps:** upload a PNG of 100×100 px, then a correct SVG; reload without saving; remove the logo.

**Expected result:** the small file is refused with its reason; the correct one shows in the preview and stays after reloading; after "Usuń" the upload button returns.

## TC-4-BRAND-04 — Default language

**Steps:** change the language to English, save, create a page, reload an existing published page and look at its `lang`.

**Expected result:** the new page's template text is in English. The existing page's text is unchanged; its `lang` is `en`. The student area keeps the student's own language. The currency and the time zone are unchanged.

## TC-4-BRAND-05 — Access

**Steps:**

1. Sign in as a member who is neither owner nor admin; open Ustawienia, Strony and `/admin/settings/brand`.
2. As the owner of a platform without a brand colour, open "Ustaw kolor marki" from the dashboard. Save another theme with the colour left empty, then choose a colour and save.

**Expected result:**

- (1) No "Marka i wygląd" in the settings and no "Motyw" in Strony; the address says the page does not exist.
- (2) The brand settings open with an empty colour. Without one, the pages keep the theme's own colour and the task stays; after choosing one, it is done.

## TC-4-BRAND-06 — The catalogue's header

**Mockup:** `Storefront`

**Steps:**

1. In the card "Katalog" upload a portrait photo, fill in "Nagłówek" and "Podpis" and save.
2. Open `/courses` on the platform's address on a desktop, on a phone and in dark mode; share its link in a messenger.
3. Remove the photo, empty both fields, save, and reload `/courses`.

**Expected result:**

- (1) The photo is saved at once and shown round; the texts with "Zapisz zmiany".
- (2) The photo, the headline and the line under it open the page; on a phone the photo is above them. The browser tab still says "Kursy i produkty". The link's preview has the photo and both texts.
- (3) The page has its usual title "Kursy i produkty" and no photo.
