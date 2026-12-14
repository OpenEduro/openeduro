# 0033 — Invoicing through invoicing services

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

PLAN 3 asks for invoicing: invoice data, VAT active or exempt, numbering, a correction on refund, and receipts (rachunki) with a simple sales record for sellers with unregistered activity (1.6b). Sales are the creator's own: the money goes to the creator's own Stripe account (ADR 0030), so the creator is the seller and every document is issued in the creator's name.

In December 2026 Polish invoices to businesses must go through KSeF (the national e-invoice system; for every seller from 1 January 2027), invoices to consumers may stay outside it, and the exact rules for receipts, installments and VAT exemptions are a matter for each creator's accountant. Polish creators already keep their invoices in an online invoicing service (Fakturownia, inFakt, wFirma and others), which numbers them, renders and e-mails the PDF, files corrections and talks to KSeF.

## Decision

**Invoices are issued by the creator's own invoicing service** (developer's decision): OpenEduro has no KSeF client and renders no invoices of its own.

- A new module `@openeduro/invoicing` with one adapter interface and three services: **Fakturownia, inFakt and wFirma**. A platform connects one service in "Płatności i faktury"; the keys are checked with the service when saved and stored sealed with `ENCRYPTION_KEY` (like video keys, ADR 0025). wFirma's application key is entered there too, with its other keys. Only the platform's owners and admins manage it.
- **Without a connected service nothing is issued.** The setup list shows "Podłącz program do faktur", and the creator can download paid orders as CSV (with the buyers' billing data and document numbers) for their accountant.
- **When:** a paid order (above 0) gets a document automatically, in a worker job; the service e-mails it to the buyer. The service numbers documents, so the mockup's numbering field is not built. The service sends invoices to KSeF according to its own settings; OpenEduro never sets KSeF options.
- **Which document:** from the seller data (1.6b): a VAT invoice with the platform's default rate; an exempt invoice ("zw") with its basis (art. 113 or art. 43) for a VAT-exempt seller; a receipt (rachunek) for unregistered activity. inFakt has no receipts, so it is not offered to unregistered sellers.
- **VAT rates:** 23, 8, 5, 0 and "zw" built in; a platform's owner or admin can add other rates. One default rate per platform; a rate per product comes later.
- **Buyer:** checkout asks "Kupuję jako: Osoba prywatna / Firma". A company gives its name, NIP (checked) and address (Poland for now); a person may tick "Chcę fakturę" (or "Chcę rachunek") and give an address. A person who does not ask gets no document; the sale is in the CSV. Unregistered sellers offer persons only. The billing data belongs to the invoicing module, keyed by the order: payments keeps no billing fields; the module itself decides what the checkout offers and stores nothing when no service is connected.
- **Installments:** one invoice for the order's total at the first payment. Subscription renewals get their own documents later; an installment plan given up keeps its invoice (no correction for the unpaid installments yet).
- **Refunds:** every refund, full or partial (also one made in Stripe's dashboard, now announced by `payments.order-refunded` too), gets a correction for the newly refunded amount, spread over the lines in proportion. A correction waits for its invoice: it is sent once the invoice is issued and fails only if the invoice failed. A receipt has no correction; the refund shows in the sales record.
- **Reliability:** each step (create, poll, e-mail) is claimed in a short transaction, talks to the service with no transaction open, and records the answer in another; tries are counted and the next one queued. A document is never created twice on purpose: Fakturownia and wFirma find an earlier one by our id; inFakt has no such id, so when it is unknown whether inFakt created a document (a timeout, a lost answer), the document is "Nie wystawiono — niepotwierdzone" and the creator confirms they checked inFakt before "Ponów". After the last try, or a refusal by the service, the document shows "Nie wystawiono" with the reason and a "Ponów" button. A document stays with the service account it was issued on: after switching to another account its corrections and retries are refused until that account is connected again. A missing default rate or exemption basis fails the document instead of falling back to "zw".
- **Where the creator sees documents:** a list in "Płatności i faktury" until the Orders screens arrive (a deviation from the mockups, which show documents on `OrderDetail` and `StudentPurchases`).
- **Sales record** for unregistered activity: per day, the day's sales less their refunds and the quarter's running total, with a CSV. No revenue-limit warning, as the limit changes every year (developer's decision; a deviation from PLAN).
- Amounts keep the order's currency; the service converts VAT to złoty when it needs to.

## Alternatives considered

- **Own invoices and our own KSeF client:** full control, but the core would carry KSeF authorisation, certificates, offline modes and legal changes for every creator, and creators would keep two sets of invoices.
- **Own invoices for consumers only, outside KSeF:** lawful, but company buyers would still need a service, and numbering, PDFs and corrections would be ours to maintain.
- **Invoices only on the buyer's request:** fewer documents, but the mockups promise an invoice with every purchase and services handle the volume.

## Consequences

- A creator needs an account with one of the services (each has its own pricing and KSeF setup); iFirma and others can be added as adapters.
- The services' APIs were built from their public documentation and are tested against fakes; parts marked as unverified in the adapters are checked by hand against real accounts (inFakt has a sandbox; Fakturownia and wFirma need test accounts).
- Every document states "card" as the payment method: payments does not record whether the buyer used a card, BLIK or Przelewy24.
- A refund counts in the sales record on the day its order was paid (payments keeps no refund dates), and an order counts with its full total on its payment day (accrual), also for installments.
- A paid-orders CSV covers at most 366 days and 10,000 orders.
- The legal points (VAT on installments, receipts versus invoices for unregistered activity) are the creator's accountant's to confirm; the services let creators adjust documents.
