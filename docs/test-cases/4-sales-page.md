# 4 — Sales page

Automated: `apps/web/e2e/sales-page.spec.ts`. Decisions: ADR 0043. Preconditions for all: signed in as the owner of a platform with a published course that has a price, a cover and at least two modules, and a second course or bundle on sale.

## TC-4-SALES-01 — Creating a sales page

**Mockup:** `SalesPage`, `PagesList`

**Steps:**

1. Strony → "+ Nowa strona". Keep "Strona sprzedażowa", choose the course in "Kurs lub produkt" and create the page.
2. Choose "O mnie" as the template of another new page.
3. In the builder, select "Cena i zakup" and choose the second course in "Kurs lub produkt"; type a button text.
4. Open "Podgląd", then publish.

**Expected result:**

- (1) The page has the course's title, program and price.
- (2) The field "Kurs lub produkt" is not shown.
- (3) The preview shows the second course and the new button text at once.
- (4) The preview and the published page look the same.

## TC-4-SALES-02 — The way to the page and the purchase

**Steps:**

1. In a private window, open `/courses` and the course's card.
2. Open `/courses/<address>?utm_source=test`.
3. Press the header's button, then the button of "Cena i zakup".
4. In the course's settings change the price. Reload the page without publishing it.
5. For a product, set a promo with an end and installments, and open its sales page.

**Expected result:**

- (1, 2) Both lead to the sales page; the query stays in the address.
- (3) The page moves to the price; the course is in the cart.
- (4) The new price is shown.
- (5) The promo's end, the price before it and the installments are shown. A screen reader says which price is the one before the reduction.

## TC-4-SALES-03 — Not on sale, hidden, unpublished

**Steps:**

1. Remove the course's price and reload the page.
2. Set the course's visibility to hidden, with a price; look at the page's source and `/sitemap.xml`.
3. Set the course back to a draft and reload the page.
4. Unpublish the sales page and open `/courses/<address>` of a course on sale.

**Expected result:**

- (1) "Sprzedaż zamknięta" without a button; the rest stays.
- (2) `noindex`; the page is not in the sitemap or the catalogue, but works by its link.
- (3) The program is not shown to visitors, but it is in the builder.
- (4) The simple page of the course.

## TC-4-SALES-04 — One page per course

**Steps:**

1. Create a second page for the same course.
2. Delete the course (without buyers) and open the page's settings; save them unchanged, then with "Żaden".

**Expected result:**

- (1) An error under the field; the focus is on it.
- (2) "Niedostępny kurs lub produkt" is chosen; both saves work, and the page's blocks of the course show nothing.
