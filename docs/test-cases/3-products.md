# Test cases — 3 Products module

Manual checks for PLAN item 3 "Products module" (ADR 0032): the "Produkty" panel for courses and products, the product editor, one cart for everything, free products with a confirmation, downloads in the student area, and bundles.

**Preconditions:** as in `3-payments.md` (Stripe in test mode, Mailpit), with the platform's Stripe account linked. Signed in as `anna@example.com` / `Demo12345!`. Cases marked "EN" are repeated with the panel language set to English.

## TC-3-PROD-01 — One panel for courses and products

**Mockups:** `ProductList`, `CourseList`

**Steps:**

1. Open "Produkty" in the sidebar. Try each tab (Wszystkie, Kursy, Ebooki i pliki, Pakiety), each sortable column in both directions, the search and the pages.
2. Open `/admin/courses`.
3. Press "+ Nowy" and each of its choices.
4. Repeat in EN and with the keyboard only.

**Expected result:**

- (1) Courses and products in one list; sorting is announced on the column headers; "Brak wyników" for a search that finds nothing; the empty state on a tab with nothing in it.
- (2) It opens "Produkty" with the "Kursy" tab. The sidebar has no "Kursy" item.
- (3) Kurs → the new course screen; Plik and Pakiet → the new product screen with that kind chosen.
- (4) Every text is in English; everything is reachable with Tab, with visible focus.

## TC-3-PROD-02 — A file product

**Mockup:** `ProductEditor`

**Steps:**

1. Create a file product. Try to activate it with no price and no file.
2. Upload an EPUB, a ZIP and an MP3 of a few hundred MB, and a file of another type. Move, rename and remove files.
3. Set a price of 0,01 zł, a compare-at price below it, then above it; set 3 installments; set a sale window ending before it starts.
4. Activate it and reload.

**Expected result:**

- (1) Inline errors on "Cena" and "Zawartość", the error count on their tabs, and the focus on the first error.
- (2) Big files upload in parts with progress; another type is refused with its rule; moves use ↑/↓ buttons.
- (3) 0,01 zł is accepted (no minimum of the app's own); the compare-at price must be above the price; the window's end must be after its start.
- (4) Everything is kept; the product shows "Aktywny".

## TC-3-PROD-03 — One cart for everything (real Stripe test mode)

**Mockups:** `Checkout`, `ThankYou`

**Steps:**

1. Open `http://akademia-anny.localhost:3000/checkout?add=product:<file product>`, then `?add=course:<course>`, and the old address `/checkout/<course>`.
2. Add a product priced in EUR.
3. Remove an item; change a price in the panel, then pay by card.
4. Open the access emails in Mailpit.

**Expected result:**

- (1) Both items are in one cart with their prices and the total; the old address lands in the cart.
- (2) "Ta pozycja ma cenę w innej walucie niż koszyk. Kup ją osobno."
- (3) The payment step says the price changed and pays the server's price. In Stripe one payment holds both items as lines. The ThankYou page lists the course and the product.
- (4) One email per item, each with a sign-in link; the product's says to download the files.

## TC-3-PROD-04 — Downloads in "Twoje produkty"

**Steps:**

1. As the buyer of TC-3-PROD-03, open the student area.
2. Download each file; copy a download address and open it signed out, and as another student.

**Expected result:**

- (1) "Twoje produkty" lists the product and its files.
- (2) Each file downloads under its own name. The copied address is not found for anyone without access.

## TC-3-PROD-05 — A bundle

**Steps:**

1. Create a bundle of a course and a file product; try to save it with one item.
2. Sell it in installments; buy it.
3. Buy the bundle's course on its own as well; refund the bundle in Stripe's dashboard.

**Expected result:**

- (1) "Wybierz co najmniej 2 pozycje."
- (2) The course opens in "Moje kursy" and the file in "Twoje produkty".
- (3) The course stays open (another order pays for it); the bundle's file closes.

## TC-3-PROD-06 — A free product, with and without a confirmation

**Mockup:** `LeadMagnet` (texts)

**Steps:**

1. Make a file product free (0), mark it as a lead magnet, keep "Wymagaj potwierdzenia e-mailem" on, and activate it.
2. Claim it from the cart; open the email's link; press "Potwierdzam"; open the link again.
3. Turn the confirmation off and claim it with another address.
4. Claim it 11 times in an hour from one browser.

**Expected result:**

- (1) A lead magnet must cost 0 ("Lead magnet musi mieć cenę 0.").
- (2) "Sprawdź skrzynkę"; the link's page confirms only on the button; then "Gotowe!" and the access email. The second time: "Ten link wygasł albo został już użyty."
- (3) Access at once and the access email, without a confirmation.
- (4) "Za dużo prób. Spróbuj za godzinę."

## TC-3-PROD-07 — The data export

**Steps:**

1. "Ustawienia" → "Dane i RODO" → "Pobierz dane (JSON)".

**Expected result:**

- `products` lists each product with its price, files, bundle items and who has access, and `orders` lists each order with its items and payments.

## TC-3-PROD-08 — The name typed at the checkout

**Steps:**

1. With a new email address, type a name and press "Dalej", but do not pay. Look the address up in Kursanci.
2. Pay, and sign in with the link from the access email.
3. Buy something else with the same address and another name.
4. Claim a free product that asks for the emailed confirmation, with another new address.
5. Buy with a coupon for 100% and a new address.

**Expected result:**

- (1) The person has the first part of the email as their name: nothing proves the address yet.
- (2) The access email and "Dzień dobry, …" use the typed name; Kursanci shows it.
- (3) The account keeps its first name.
- (4) The typed name shows in Kursanci once the link is confirmed.
- (5) As in (1): an order for nothing proves nothing about the address.
