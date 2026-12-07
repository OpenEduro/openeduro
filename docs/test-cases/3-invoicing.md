# Test cases — 3 Invoicing

Manual checks for PLAN item 3 "Invoicing" (ADR 0033): the invoice data, VAT rates, connecting an invoicing service (Fakturownia, inFakt, wFirma), documents issued after a payment, corrections after refunds, the buyer's billing data at checkout, the CSV of paid orders and the sales record of unregistered activity.

**Preconditions:** as in `3-payments.md` (Stripe in test mode, the platform's Stripe account linked, Mailpit), `pnpm db:migrate` run after this change and the worker restarted. Test accounts: an inFakt sandbox account (`api.sandbox-infakt.pl`, its API key), a Fakturownia trial account (account address and API token; KSeF in its DEMO mode if checked), and a wFirma account with API keys and an application key. Signed in as `anna@example.com` / `Demo12345!`. Cases marked "EN" are repeated with the panel language set to English.

## TC-3-INV-01 — Invoice data and VAT rates

**Mockup:** `SettingsPayments` ("Dane do faktur")

**Steps:**

1. Open "Płatności i faktury". In "Dane do faktur" choose a company that is VAT-exempt; save without the exemption basis; then pick "Zwolnienie podmiotowe (art. 113)" and save.
2. Switch to an active VAT payer; choose the default rate 8%; save.
3. In "Stawki VAT" add a rate `4` with 4%; add it again; make it the default and try to remove it; set 23% back and remove it.
4. Use only the keyboard; repeat in EN.

**Expected result:**

- (1) The save is refused with the error under "Podstawa zwolnienia", focus moves there; then it saves with a snackbar. No "Numeracja faktur" field (the service numbers documents).
- (2) The default rate is kept after a reload.
- (3) Adding a duplicate is refused under its field; removing the default rate is refused with a reason; the last removal succeeds.
- (4) Dialogs return focus to their button; all texts are in English.

## TC-3-INV-02 — Connecting a service

**Mockup:** none (deviation, ADR 0033)

**Steps:**

1. In "Program do faktur" choose Fakturownia, enter a wrong token, press "Połącz".
2. Enter the right account address and token.
3. Reload the page; press "Zmień dane dostępu" and save with the token field empty.
4. Repeat with inFakt (sandbox) and with wFirma (all four keys); for wFirma try a wrong application key.
5. Press "Odłącz" and confirm.
6. Look at the dashboard's setup list before and after connecting.
7. With the keyboard only: press "Połącz" with no service chosen; connect a service; then disconnect it. Type a key for wFirma, switch to Fakturownia and back.

**Expected result:**

- (1) "Nieprawidłowe dane dostępu" in the form; nothing saved.
- (2) Connected, with the service's name; the keys are never shown again.
- (3) The saved token is kept.
- (4) Each service connects with its real keys; wrong keys are refused.
- (5) The section shows no service; nothing is issued for new orders.
- (6) "Podłącz program do faktur" is listed until a service is connected.
- (7) The focus goes to the first service's card and a screen reader reads "Wybierz program do faktur." with it; after connecting it is on "Zmień dane dostępu"; after disconnecting on the heading "Program do faktur". The form's "Połącz" sits in the sticky save bar with "Anuluj". Keys typed for wFirma are gone after switching; the browser offers no saved password for a key field.

## TC-3-INV-03 — An invoice for a company

**Mockups:** `Checkout`, `EmailReceipt` (the service's e-mail instead)

**Steps:**

1. With Fakturownia connected, buy a priced course at checkout as "Firma": first enter a NIP with a wrong check digit, then a real test NIP, the company's name and address; pay with a Stripe test card.
2. Wait a minute; open "Dokumenty" in "Płatności i faktury"; open the document in the service.
3. Check the buyer's inbox (the address given at checkout).
4. Repeat with inFakt and with wFirma.

**Expected result:**

- (1) The NIP error appears under its field and the form does not go on until it is right.
- (2) The document is "Wystawiona" with the service's number; in the service the buyer, NIP, address, the course, the gross amount, the default VAT rate and "zapłacono" are correct. KSeF follows the service's own settings.
- (3) The service's e-mail with the invoice arrived; the list says the e-mail was sent.
- (4) The same with each service (inFakt shows "W trakcie" briefly while it issues the invoice in the background).

## TC-3-INV-04 — A person, with and without an invoice

**Mockup:** `Checkout`

**Steps:**

1. Buy as "Osoba prywatna" without ticking "Chcę fakturę".
2. Buy again ticking "Chcę fakturę", with an address.
3. Disconnect the service and open the checkout.

**Expected result:**

- (1) No document is created; the order is in the CSV of paid orders.
- (2) An invoice for the person with the address.
- (3) No billing questions at checkout (nothing would be issued).

## TC-3-INV-05 — Corrections

**Steps:**

1. For an invoiced order, refund part of it in Stripe's dashboard (test mode); then refund the rest.
2. For an order with an installment plan, check the first invoice.

**Expected result:**

- (1) A correction for each refund, for the newly refunded amount, spread over the lines; each refers to the invoice in the service.
- (2) One invoice for the order's total at the first payment; later installments add no documents.

## TC-3-INV-06 — A service that refuses or is down

**Steps:**

1. Break the connection in the service (revoke the token) and buy something as a company.
2. Wait for the retries to end; filter the list by "Nie wystawiono".
3. Restore the token, reconnect, press "Ponów".

**Expected result:**

- (2) The document shows "Nie wystawiono" with a reason that names no personal data.
- (3) It becomes "Wystawiona"; the service has exactly one invoice for the order.

## TC-3-INV-07 — Unregistered activity

**Mockup:** `Onboarding5` ("Kto wystawia faktury?"; the private seller option is the app's, 1.6b)

**Preconditions:** a platform whose seller is "Osoba prywatna (działalność nierejestrowana)", with Fakturownia connected.

**Steps:**

1. Choose inFakt in "Program do faktur".
2. Open the checkout.
3. Buy with "Chcę rachunek" ticked; refund it.
4. Open "Ewidencja sprzedaży" for this quarter; download its CSV.

**Expected result:**

- (1) A warning that inFakt issues no receipts.
- (2) No "Firma" option; the box reads "Chcę rachunek".
- (3) A rachunek in the service; no correction after the refund.
- (4) The day with its amount less the refund and the quarter's running total; no revenue-limit warning. The CSV opens in a spreadsheet with Polish characters intact.

## TC-3-INV-08 — CSV of paid orders and the data export

**Steps:**

1. In "Eksport CSV" pick this month; download; open it in a spreadsheet.
2. Pick a range over 366 days.
3. Download the platform's data export (Ustawienia → Dane).

**Expected result:**

- (1) Every paid order with its date, buyer, billing data, items, total, refunds, currency and document number; a buyer name starting with `=` is shown as text. The page stays where it is and "Pobieranie rozpoczęte." is announced.
- (2) The range is refused under its fields.
- (3) The export has an `invoicing` part with documents and billing data, and no service keys.
- A period with more than 10 000 paid orders (a large test platform) is refused under "Do" with the most one file takes; without the owner's or an admin's role the route refuses the file and the form says so above it.

## TC-3-INV-09 — EN and screen readers

**Steps:**

1. Switch to EN; repeat TC-3-INV-01 and 02 and open the checkout's billing questions.
2. With a screen reader, go through "Program do faktur", the documents table and the checkout's "Kupuję jako".

**Expected result:**

- (1) All labels, hints and errors are in English.
- (2) Radio groups announce their names and choices; the documents table is announced by its caption, each row by its order number; status changes ("Wystawiona", "Nie wystawiono") are readable. Changing the status filter keeps the chosen status while the list loads.

## TC-3-INV-10 — A document the service may have created (inFakt)

**Mockup:** none (deviation, ADR 0033)

**Preconditions:** inFakt (sandbox) connected; a way to cut the connection while a document is created (e.g. a firewall rule or a proxy that drops inFakt's answer).

**Steps:**

1. Buy as a company and cut the connection while the invoice is created; filter the documents by "Nie wystawiono".
2. Press "Ponów"; press "Ponów" in the dialog without ticking the box; then "Anuluj".
3. Check in inFakt that the invoice is not there; press "Ponów", tick "Sprawdzono w inFakt: tego dokumentu tam nie ma", press "Ponów".
4. Connect another inFakt account (or switch sandbox off) and retry a document sent to the first one.

**Expected result:**

- (1) "Nie wystawiono" with "Nie wiadomo, czy serwis do faktur utworzył dokument…"; nothing is sent again on its own.
- (2) A dialog asks to check in inFakt first; the box is refused with its error and gets the focus; "Anuluj" returns the focus to the row's "Ponów".
- (3) A snackbar "Ponowiono…", the focus on the heading "Dokumenty"; the invoice is issued once.
- (4) The reason says the service is connected to another account; for Fakturownia and wFirma the document's account is named.
