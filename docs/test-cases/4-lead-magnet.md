# 4 — Lead magnet page

Automated: `apps/web/e2e/lead-magnet.spec.ts`; the creator's documents in `apps/web/e2e/fresh-install/onboarding.spec.ts`. Decisions: ADR 0044. Preconditions for all: signed in as the owner of a platform with an active file product priced at 0 and one with a price.

## TC-4-LEAD-01 — Creating the page

**Mockup:** `LeadMagnet`

**Steps:**

1. Strony → "+ Nowa strona". Choose the paid product, then the template "Zapis na darmowy materiał".
2. Choose the free product and create the page.
3. In the builder select "Formularz zapisu" and type a button text. Open "Podgląd", then publish.
4. Create a page from the same template without a product.

**Expected result:**

- (1) The choice is cleared; the list has only products priced at 0. Without any, the hint says how to add one.
- (2) The page has the product's title and the form.
- (3) The new button text shows at once; the preview and the published page look the same. The preview's form sends nothing.
- (4) The builder says to choose a product priced at 0; the published page shows no form.

## TC-4-LEAD-02 — Signing up

**Steps:**

1. In a private window open `/products/<address>` of the free product.
2. Send the empty form; correct the name with the keyboard only.
3. Send it with an email, first new, then of an existing student.
4. Open the link from the email and confirm.
5. Turn off the emailed confirmation in the product's settings and sign up again.
6. Do step 2 on a phone and at 200% zoom.

**Expected result:**

- (1) It leads to the page.
- (2) Errors are under their fields; the focus goes to the first one and stays in the field while typing.
- (3) Both get the same answer, "Sprawdź skrzynkę".
- (4) "Gotowe!", and the email with the access.
- (5) The access email comes at once.
- (6) Nothing is cut off, and the page does not scroll sideways.

## TC-4-LEAD-03 — Documents and the consent

**Steps:**

1. Set the terms and the privacy policy in Ustawienia → Regulamin i zgody. Open the page.
2. Send the form without accepting them; open the terms from the checkbox.
3. In another tab change the terms' address, then accept and send.
4. Tick the consent to news, sign up and confirm. Look at the student in the panel.

**Expected result:**

- (1) A checkbox with links to both.
- (2) An error under the checkbox; the terms open in a new tab, and what was typed stays.
- (3) A message that the documents changed; the checkbox is empty and has the new link.
- (4) The marketing consent has its date.

## TC-4-LEAD-04 — Closed

**Steps:**

1. Open the page, then give the product a price in another tab. Send the form.
2. Reload the page. Do the same with a retired and an archived product.

**Expected result:**

- (1) "Zapisy zamknięte" above the form; no email comes.
- (2) "Zapisy zamknięte" instead of the form; the rest of the page stays.
