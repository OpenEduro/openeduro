# Test cases — 3 Creator screens

Manual checks for PLAN item 3 "Creator screens". This file starts with the products panel: `ProductList`, `ProductEditor` and `ProductBuyers` (ADR 0035). The item's other screens add their cases here when they are built.

**Preconditions:**

- `pnpm db:seed:qa` on the database `openeduro_qa` (see `regression.md`).
- Stripe in test mode and Mailpit, as in `3-payments.md`.
- Signed in as `anna@example.com` / `Demo12345!` on Akademia Anny.
- Cases marked "EN" are repeated with the panel language set to English.
- Each case is checked at 1440 px and at 390 px wide, in the light and the dark theme.

## TC-3-CS-01 — The list at a glance

**Mockups:** `ProductList`

**Steps:**

1. Open "Produkty".
2. Look at the header, the type tabs, the rows and the pages.
3. Narrow the window to 390 px.

**Expected result:**

- (2) The header shows the count of items.
  - Type tabs with nothing in them show no "(0)".
  - Every row shows a cover, or the placeholder of its kind, then the name, type, price, sales, status and date.
  - Rows without a cover keep the same height as rows with one.
- (3) Rows become cards (cover, name, type, price, status, ⋯) with no sideways scrolling. The filters open in a sheet.

## TC-3-CS-02 — Filters and saved views

**Mockups:** `ProductList`

**Steps:**

1. Filter by status (each status of a course and of a product), then by "Darmowe", "Płatne", "Lead magnet" and "W sprzedaży teraz".
2. Combine a filter with a type tab, a sort and a search. Reload the page, then use Back.
3. Save the current list as a view named "Szkice ebooków". Clear the filters, then pick the view again.
4. Sign in as another member of the platform.
5. Open "Zarchiwizowane".

**Expected result:**

- (1) Only matching rows show. "W sprzedaży teraz" leaves out the seeded product whose sale has ended and the draft.
- (2) Filters, tab, sort and search survive a reload and follow Back and Forward.
- (3) The view brings back exactly the saved list. A 21st view is refused with a message.
- (4) The other member does not see Anna's views.
- (5) Only archived rows show, and they show nowhere else.

## TC-3-CS-03 — Row actions

**Mockups:** `ProductList`

**Steps:**

1. Open ⋯ on a published course, an active file product and a draft bundle, with the mouse and with the keyboard (Enter, arrows, Escape).
2. Choose "Kopiuj link Kup" and paste the link into a private window.
3. Choose "Podgląd".
4. Change a product's status from the menu.

**Expected result:**

- (1) The menu shows only the status changes allowed from the row's state. Escape closes it and returns the focus to ⋯.
- (2) A snackbar confirms the copy. The pasted `/checkout?add=<kind>:<address>` on the platform's address opens the cart with the item.
- (3) The item's student-facing view opens in a new tab.
- (4) A dialog asks to confirm. On success it closes, a snackbar appears and the row shows the new status.

## TC-3-CS-04 — Bulk actions and CSV

**Mockups:** `ProductList`

**Steps:**

1. Select two rows, then "Zaznacz wszystkie (N)" for the whole filter.
2. Change the status of the selection.
3. Archive the selection.
4. Export CSV of the selection, then of the filtered list with nothing selected.

**Expected result:**

- (1) A bar shows the number selected and the actions, and a screen reader announces the count.
- (2) A status that does not apply to every selected item names those it skipped.
- (3) The archived items leave the list and show under "Zarchiwizowane".
- (4) The CSV holds exactly those rows, with the columns name, type, status, price, currency, sales, date added and address. Polish characters open correctly in a spreadsheet.

## TC-3-CS-05 — Duplicating

**Mockups:** `ProductList`, `ProductEditor`

**Steps:**

1. Duplicate a file product with two files and a cover.
2. Duplicate a bundle.
3. Duplicate a course with video lessons.
4. Open each copy.
5. Remove a file from the copy.
6. On a hosted edition at its product limit, try to duplicate.

**Expected result:**

- (1–3) A dialog confirms. Each copy opens as a draft named "<name> (kopia)" with a free address.
- (4) Each copy has the price, descriptions, cover and content of its original, and no sales or buyers. Its media play and download at once.
- (5) The original still has both of its files and still downloads them.
- (6) It is refused with the limit message, as with "+ Nowy".

## TC-3-CS-06 — Archiving and deleting

**Mockups:** `ProductList`, `ProductEditor`

**Steps:**

1. Archive a product that has buyers.
2. As one of its buyers, open "Twoje produkty", and try to add it to the cart through its "Kup" link.
3. Restore it.
4. Open ⋯ on a product that has buyers, then on a new product nobody bought.
5. Try to delete an item that a bundle, a coupon or an offer names.
6. Delete the new product.

**Expected result:**

- (2) The buyer still downloads its files. The cart says the item is no longer for sale.
- (3) It returns with its previous status.
- (4) Only the product nobody bought offers "Usuń". The other offers only "Archiwizuj".
- (5) The refusal names the bundle, coupon or offer.
- (6) The dialog asks for the product's name, and the button stays disabled until the name matches. The product disappears.

## TC-3-CS-07 — The editor's layout and sidebar

**Mockups:** `ProductEditor`

**Steps:**

1. Open a file product.
2. Scroll through the sections.
3. Press "Opublikuj".
4. Copy the "Kup" link from the sidebar.
5. Press the buyers' count.
6. Narrow the window to 390 px.

**Expected result:**

- (1–2) One page with Podstawy, Cena, Zawartość and Dostępność, and no tabs.
  - The sidebar stays in view, with the status, the main action, the link, "Podgląd", sales, buyers, "Duplikuj" and "Archiwizuj".
  - The sticky save bar is always reachable.
- (3) The status changes, or the editor names what is missing (a ready file, two bundle items) and focuses it.
- (4) A snackbar confirms the copy.
- (5) The buyers screen opens.
- (6) The sidebar moves above the sections.

## TC-3-CS-08 — Cover and descriptions

**Mockups:** `ProductEditor`

**Steps:**

1. Upload a JPG cover. Replace it with a WebP, then try an SVG and a 12 MB file. Remove the cover.
2. Fill the long description with headings, bold, a list and a link. Paste text from a website that contains a script and inline styles.
3. Save and reload.
4. Use the long description's toolbar with the keyboard only.

**Expected result:**

- (1) The cover shows cropped in the editor and the list. The SVG and the 12 MB file are refused with messages under the field.
- (2–3) The formatting is kept. The script and the styles are gone after saving.
- (4) Every toolbar button is reachable with Tab, labelled and shows a pressed state.

## TC-3-CS-09 — Price, promo and sale window

**Mockups:** `ProductEditor`

**Steps:**

1. Set the price to 99, "compare at" to 149 and 3 installments.
2. Tick "lead magnet".
3. Untick it.
4. Set a promo price of 79 from tomorrow 10:00 to the day after at 22:00. Then try a promo at or above the price, and a promo window outside the sale window.
5. Set a sale window with times.
6. During the promo, add the product to the cart, apply a 10% coupon and pay.
7. After the promo ends, open the cart again.

**Expected result:**

- (1) The summary reads "99,00 zł", "149,00 zł" struck through with "−34%", and "3 × 33,00 zł".
- (2) The price fields are fixed at 0 and disabled.
- (4) Each wrong value gets its own error under its field. The time zone is named beside the times.
- (5) The sidebar's countdown reads "Start za …", then "W sprzedaży jeszcze …".
- (6) The cart and Stripe charge 79 minus 10%. The order and its invoice show that amount.
- (7) The cart shows the regular price before paying.

## TC-3-CS-10 — Buyers

**Mockups:** `ProductBuyers`

**Steps:**

1. Open the buyers of a product with several buyers. Search and page through them.
2. "Przyznaj dostęp" to a new email with "send the link" ticked.
3. Grant the same email again.
4. Grant access to a bundle.
5. "Wyślij link ponownie" to a buyer several times in a row.
6. "Odbierz dostęp" from the manual grant.
7. Open the menu of a buyer with a paid order.
8. Export CSV.

**Expected result:**

- (1) Name, email, date, amount and access are shown. Search finds a buyer by name and by email.
- (2) Mailpit has the access email. The new row shows "Ręcznie" and no amount. No order or invoice is created.
- (3) "Ta osoba ma już dostęp do produktu." appears under the field.
- (4) The bundle's courses open for that person too.
- (5) After the limit, a message asks to wait.
- (6) The person can no longer download.
- (7) It offers no revoke, only a link to the order.
- (8) The CSV holds the filtered buyers.

## TC-3-CS-11 — Course rows share the actions (EN)

**Mockups:** `ProductList`

**Steps:**

1. In English, use every row action on a course, including duplicate, archive and the cover in its settings.
2. Repeat TC-3-CS-03 with the keyboard only and a screen reader.

**Expected result:**

- (1) Every text is in English. A course and a product behave the same wherever the ADR says they do.
- (2) The menu, dialogs, bulk bar and filter sheet are reachable with Tab and have visible focus. Each control is announced with its name and state.
