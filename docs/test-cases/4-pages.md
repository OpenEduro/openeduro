# Test cases — 4 Pages module

Manual checks for PLAN item 4 "Pages module" (ADR 0027): the list of pages, a page created from a template, the builder's autosave, publishing and versions, images, the preview of the draft, the search engine fields and the published pages on the platform's address.

**Preconditions:** `pnpm db:migrate`, `pnpm storage:setup`, then `pnpm dev` with `PLATFORM_DOMAIN=localhost:3000` (the platform's address is then `http://<address>.localhost:3000`); signed in as `anna@example.com` / `Demo12345!` (the platform owner). Cases marked "EN" are repeated with the panel language set to English ("Moje konto" → "Język panelu").

## TC-4-PAGES-01 — The list of pages and its states

**Mockup:** `PagesList`

**Steps:**

1. On a platform with no pages, open "Strony" in the sidebar (Marketing).
2. Create six pages (TC-4-PAGES-02), then open "Strony" again.
3. Search for "lodz" (a page named "Łódź"), then for "/o-mnie", then for "xyz".
4. Press "Wyczyść wyszukiwanie"; go to the second page.
5. Repeat 1–4 in EN, and with the keyboard only.

**Expected result:**

- (1) "Utwórz pierwszą stronę" with its description and "Utwórz stronę"; the page matches the mockup's empty state.
- (2) Five pages per page, by name: the name (a link to the builder), the address below it in monospace, the status ("Szkic", "Opublikowana", "Opublikowana · zmiany w szkicu") and the "Ustawienia" and "Usuń" buttons. No "Motyw" or "Wejścia (30 dni)" columns (Theme SDK and analytics come later).
- (3) Found without the "Ł", by the address too; "xyz" shows "Brak wyników dla „xyz”" with the hint and "Wyczyść wyszukiwanie".
- (4) The full list is back; the second page shows the sixth page.
- (5) Every text is in English; every action is reachable with Tab and visible focus.

## TC-4-PAGES-02 — A new page from a template

**Mockup:** `PagesList` ("+ Nowa strona")

**Steps:**

1. Press "+ Nowa strona"; press "Utwórz stronę" with empty fields.
2. Type the name "Łódź — Pewność siebie!"; then change it to "O mnie".
3. Type the address "admin"; change the name to "O mnie 2"; then type the address "o mnie"; then "o-mnie/".
4. Choose each template in turn (look only), then "Strona sprzedażowa", and press "Utwórz stronę".
5. Create a second page with the address of the first.

**Expected result:**

- (1) "To pole jest wymagane." under both fields; the focus goes to the name.
- (2) The address fills in as the name is typed: "/lodz-pewnosc-siebie", then "/o-mnie".
- (3) "Tego adresu używa sama platforma. Wybierz inny." for "admin"; the typed address stays when the name changes; the format rule for "o mnie"; "o-mnie/" is accepted as "/o-mnie".
- (4) The three templates have their titles and descriptions; the builder opens on the new page, whose text is in the platform's language (Polish on a Polish platform, whatever the panel's language), with the page's name as its search engine title.
- (5) "Ten adres ma już inna strona." under the address; the dialog stays open.

## TC-4-PAGES-03 — Settings and deletion

**Mockup:** `PagesList`

**Steps:**

1. Press "Ustawienia strony …" on a draft page; change its name (the address stays as it was), then its address; save.
2. Press "Usuń stronę …" on a draft page; then on a published page; confirm the second.
3. Use only the keyboard; check with a screen reader.

**Expected result:**

- (1) "Zapisano ustawienia strony." and the row shows the new name and address.
- (2) The draft's confirmation says the page and its versions will be gone; the published page's says its address stops working. After confirming: "Usunięto stronę …", the row is gone and the focus is on the "Strony" heading.
- (3) The dialogs are announced with their titles; the buttons are named with the page ("Usuń stronę O mnie").

## TC-4-PAGES-04 — Autosave and conflicts

**Mockup:** `Builder`

**Steps:**

1. Open a page in the builder; change a heading's text and wait.
2. Close the browser tab right after a change.
3. Open the same page in two tabs; change something in the first and wait; then change something in the second.
4. Stop the network (developer tools: offline), change something, wait; turn it on and press "Spróbuj ponownie".

**Expected result:**

- (1) The top bar shows "Zapisywanie…", then "Zapisano teraz"; the time grows ("Zapisano 1 min temu"). After a reload the change is there.
- (2) The browser asks before leaving.
- (3) The second tab shows "Strona zmieniła się w innym miejscu" with "Wczytaj ponownie"; after it, the first tab's change shows. Nothing of the first tab's change is lost.
- (4) "Nie udało się zapisać zmian." in the danger colour, announced; after "Spróbuj ponownie" the change is saved.

## TC-4-PAGES-05 — Publishing and versions

**Mockup:** `Builder`

**Steps:**

1. Press "Opublikuj"; then change something.
2. Press "Opublikuj zmiany"; then "Historia wersji".
3. Restore "Wersja 1"; then press "Wycofaj publikację".
4. Press X.

**Expected result:**

- (1) "Opublikowano stronę." is announced and the button reads "Opublikowana" (disabled); after the change it reads "Opublikuj zmiany", and the list shows "Opublikowana · zmiany w szkicu".
- (2) Two versions, newest first, with their dates; the newest is "na żywo"; the hint says a restored version goes into the draft.
- (3) The editor reloads with the first version's content; the published page does not change until it is published. After unpublishing, the list shows "Szkic".
- (4) The list of pages opens; nothing typed is lost.

## TC-4-PAGES-06 — Images

**Mockup:** `Builder` (block list: "Obraz")

**Steps:**

1. Insert "Obraz" from the block list (with the "+" or Enter); press "Wybierz: Obraz" and pick a GIF; then a JPEG photo from a phone (with EXIF data).
2. Leave "Tekst alternatywny" empty, then fill it; then tick "Obraz dekoracyjny".
3. In the page's settings (nothing selected), choose "Obraz do udostępniania".
4. Undo the image's removal (remove it, then Ctrl+Z).

**Expected result:**

- (1) The GIF is refused before sending ("Nieobsługiwany format pliku."); the photo uploads with a percentage, then shows small with its size in pixels, and "Wgrano obraz." is announced.
- (2) The preview shows the image no wider than its place, without layout shift. A screen reader reads the alternative text; a decorative image is skipped.
- (3) The sharing image shows small with its size; the hint says 1200 × 630 px is best.
- (4) The image is back and still loads.

## TC-4-PAGES-07 — The draft's preview

**Mockup:** `Builder` ("Podgląd")

**Steps:**

1. Change something and press "Podgląd" at once.
2. Check the preview with the developer tools and a screen reader; switch the system to dark mode.

**Expected result:**

- (1) A new tab opens with the saved change, without the panel's sidebar, top bar or styles.
- (2) `<html lang>` is the platform's language; `<meta name="robots" content="noindex, nofollow">`; the page's own title without " · OpenEduro"; one `main`; no editor code in the scripts.

## TC-4-PAGES-08 — Search engine fields

**Mockup:** `Builder` (the page's settings)

**Steps:**

1. With nothing selected, fill "Tytuł strony (SEO)" and "Opis strony (SEO)"; set "Ukryj przed wyszukiwarkami" to "Tak".
2. Add an expandable section with a question and an answer.

**Expected result:**

- (1) The preview's title is the SEO title. After publishing, the public page has the description, the canonical address and Open Graph, `<meta name="robots" content="noindex, follow">`, and `/sitemap.xml` leaves it out.
- (2) After publishing, the public page's JSON-LD has `FAQPage` with the question and its answer (check with Google's Rich Results Test).

## TC-4-PAGES-09 — The published page on the platform's address

**Mockup:** `Builder` (what visitors see)

**Steps:**

1. Publish a page at `/oferta`; open `http://<address>.localhost:3000/oferta` in a private window.
2. Look at the page with the developer tools, a screen reader and Lighthouse (mobile).
3. Open `/sitemap.xml`, `/robots.txt` and `/_site/oferta` on the same address.
4. Unpublish the page and reload; then open `/` with no page at `/`; then publish a page at `/` and open `/`.
5. Schedule the platform's deletion (Ustawienia → Dane) and open the page again; cancel the deletion.

**Expected result:**

- (1) The published version, not the draft; nothing of the panel; works without JavaScript.
- (2) `<html lang>` is the platform's language, one `main`, no editor code. Lighthouse: Accessibility and SEO 100.
- (3) The sitemap lists the published, indexable pages; robots allows all but `/admin` and `/api` and points at the sitemap; `/_site/…` is not found.
- (4) "Nie ma takiej strony" with a link to the home page (status 404). `/` opens the student area until a page has `/`, then shows that page.
- (5) Not found while the deletion is scheduled; back after cancelling.
