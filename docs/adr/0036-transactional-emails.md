# 0036 — Transactional emails

- **Status:** Accepted
- **Date:** 2026-12-21

## Context

PLAN 3 asks for the transactional emails "course access, order confirmation, login link" from the mockups `EmailWelcome`, `EmailReceipt` and `EmailLoginLink`. Each mockup shows:

- a header with the platform's name;
- the message;
- one button;
- a footer with the seller's name and address and the line "Wiadomość transakcyjna — dostajesz ją, bo masz konto w …".

Today every email is plain text (`@openeduro/email`, SMTP). Students already get these emails from the platform's name (ADR 0028):

- the welcome to a course or a product, sent from a retried job on `enrolments.student-enrolled` and `products.access-granted`;
- the login link;
- the password reset;
- the address verification;
- the free-product confirmation (ADR 0032).

There is no order confirmation. Invoices are emailed to the buyer by the creator's invoicing service (ADR 0033).

## Decision

**Our own HTML layout** (developer's decision), no email framework:

- `@openeduro/email` renders one layout: tables and inline styles, at most 600 px wide, `lang`, a hidden preheader, and light colours only.
- Every message is sent as HTML together with a plain-text version built from the same content.
- Values are always HTML-escaped. Links are only the platform's own addresses, and a button is a plain link.
- Header: the platform's name in its brand colour, falling back to the default accent. There is no logo, because stored files are only reachable through expiring signed URLs. The logo comes when files get public URLs.
- Button: the brand colour with white text. The brand colour already has AA contrast with white (1.6b).
- Footer:
  - the seller's name, the platform's name, and the seller's address (1.6b), or the platform's name alone when the creator has given no seller data;
  - the transactional line in the student's language.

**Every email to students uses the layout** (developer's decision):

- course access and product access (`EmailWelcome`);
- the order confirmation (`EmailReceipt`);
- the login link (`EmailLoginLink`);
- the password reset;
- the address verification;
- the free-product confirmation.

Emails to creators keep OpenEduro's own plain text, since they are not part of a creator's brand.

**The order confirmation** is new. A job on `payments.order-paid` emails the buyer once per order. On an installment plan only the first payment sends it. The email contains:

- the order number;
- each item with its kind ("Kurs", "Produkt" for a file, "Pakiet") and its price after the discount;
- the coupon code and what it took off, as a sentence under the table, since the prices already include it;
- the total, with "w tym VAT" when the seller is a VAT payer;
- for an installment plan, the instalments ("1 z 3") and the total;
- one button to the student area.

A cart discounted to 0 gets the confirmation too, with a total of 0.

**Invoices stay with the invoicing service** (developer's decision, ADR 0033):

- The confirmation attaches no PDF.
- When the buyer asked for a document, the confirmation says it will come in a separate email from the creator's invoicing service, and names that service.
- Without a connected service it says nothing about invoices.

**Sending:**

- **From a job, retried:** the welcome emails (already) and the order confirmation. A failed send throws only the SMTP error code (CLAUDE.md 11), so the job is retried.
- **Inline:** the login link, the password reset and the verification stay as they are, because the student is waiting for them. They are sent without making the caller wait (ADR 0028).

The auth package learns a platform's brand and seller through a callback the app passes in, so it does not depend on the organization module.

## Alternatives considered

- **React Email or MJML:** better Outlook coverage and a preview server, but new dependencies and a JSX or XML render step for about six emails built on one layout.
- **Our own invoice email with the PDF:** it would duplicate the service's email. It would also mean downloading PDFs through three adapters whose details are still unverified against real accounts (ADR 0033).
- **Branded emails to creators:** their emails are OpenEduro's (sign-up, reset, deletion), not a platform's.

## Consequences

- No logo in emails until files have public URLs.
- The payment method ("BLIK" in the mockup's preheader) is not shown, because orders do not store it (ADR 0033 deviation).
- A course or product bought by a student brings two emails: the order confirmation, and the access email with its sign-in link (as in the mockups).
- Consumer law asks that the confirmation of a digital-content purchase records the buyer's consent to immediate supply and their loss of the right of withdrawal. That consent is collected at the checkout with the creator's legal links (PLAN 3 "Creator's legal links"). The confirmation will show it once it exists.
- The order confirmation keeps no record of being sent. A retry after a failed send is safe, because the send is the job's last step. A send that reached the mailbox but reported a failure, or a job delivered twice, would send it twice; that is rare and does little harm.
- The sender's display name is the platform's name, which the creator chooses (ADR 0028). A name that copies another sender (e.g. "PayPal") is possible; the address stays the installation's `EMAIL_FROM`. A reserved-name check is a follow-up.
- Email texts come from the modules' PL/EN messages. Creators editing them comes with the i18n overrides panel (PLAN 1.4 "Later").

## Implementation notes

- **`@openeduro/email`:**
  - `renderStudentEmail` is the layout. It refuses a button link that is not absolute http(s) and a colour that is not `#RRGGBB`.
  - The templates, with their PL/EN messages, are `studentLinkEmail`, `studentAccessEmail`, `freeClaimEmail` and `orderConfirmationEmail`.
  - Auth's old plain-text student templates and the web's free-claim messages were removed.
- **Auth:**
  - Requests reach the brand through the `studentBrand` config callback.
  - Jobs pass the brand themselves (`brand` on `sendStudentWelcome` and `sendToStudent`).
  - A failed or missing lookup sends the email with `FALLBACK_BRAND_COLOR`, the same value as the organization module's default.
  - `sendToStudent` is the generic send for jobs: auth resolves the platform, the person, their language and the student area, and the job builds the email.
- **Invoicing:** `orderDocumentPlan` gives the order confirmation the same decision that `queueOrderInvoice` makes, through one shared helper, so the email never promises a document that is not issued.
- **The `order-confirmation` module** in `@openeduro/app` composes payments, organization, products and invoicing.
- **Review fixes:**
  - The sign-in link and the password reset look up the brand in the background, so response times still do not tell whether an address has an account.
  - `sendToStudent` sends only to members of the platform.
  - Access dates follow the student's language.
  - An unknown invoicing service is not named.
  - A free claim whose brand lookup fails is still emailed.
- **Deviations from the mockups:**
  - Offers added in the cart are not marked "(oferta)", because order items do not record that they were offers.
  - The transactional line reads "…masz konto na platformie {platform}", since the platform's name cannot be declined.
  - The login link has no greeting, as in its mockup.
  - The subject is "Zamówienie #N — potwierdzenie", without "i faktura", because the invoice comes from the service.
