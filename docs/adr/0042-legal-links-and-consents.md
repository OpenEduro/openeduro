# 0042 — The creator's legal links and the buyers' consents

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 3 has two items left before the beta: "Creator's legal links" and "Marketing consent". Earlier decisions wait for them: the links belong in the panel's settings (ADR 0013), the text of the withdrawal waiver is to be stored with the order (ADR 0030) and shown in the order confirmation (ADR 0036), and the creator's own confirmation at an import is no marketing consent (ADR 0038). Mockups: `Checkout`, `LeadMagnet`, `StudentAccount`.

## Decision

The developer approved D1–D7 on 2026-12-30.

**A module `consents`** owns two tables, both with tenant RLS:

- `legal_links`: one row per platform, the address of the terms and of the privacy policy. An address is `https://…`, or a path (`/regulamin`) of a page published in the builder.
- `consent`: one row per consent, with its kind (`terms`, `withdrawal`, `marketing`), the exact text and links shown, the language, where it was given, the order, and when it was given, confirmed and withdrawn. Rows are never rewritten: withdrawing sets a time, consenting again adds a row. No name, email or IP address is stored.

**Terms (D1, D2, D6).** Both links are optional. With one or both set, the checkout and the claim of a free product require a tick that names and links exactly those documents. With none, there is no such tick and selling goes on; the settings screen and the dashboard's setup list remind the creator. When the links change while a page is open, the server refuses the form and shows it again, so what is stored is what was seen. Changed terms are not accepted again: the record proves the address and the time, not the document's content.

**Marketing (D3, D4, D7).** An optional, unticked box with a fixed PL/EN text that names the platform. It counts from the moment it is given. For a free product with a confirmation by email it counts only once the link is confirmed: until then the row holds a hash of the link's token and no person. A consent ticked at a checkout that was never paid is withdrawn when the same buyer starts again without the tick. People added by hand or from a file have none, and may switch it on themselves.

**The student's account** has a switch that gives and withdraws the consent at once.

**The panel.** The student's page shows since when the consent lasts, the list has the tab "Zgoda marketingowa", and the CSV a column. Consents are in the platform's export and in the student's copy of their data.

**The order confirmation** repeats the waiver's text and links the documents the buyer accepted.

**Deleting an account (D5)** removes the marketing consent and the consents given without an order. Those of an order stay with it, as the proof of its contract.

**Links are also shown** in the footer of the catalogue, checkout and 404 pages, under the student sign-in and in the student area. Pages of the builder get nothing: they hold only what the creator put there (ADR 0026).

## Alternatives considered

- **Columns on the order and on the student's profile:** two proofs in two shapes, and none for a free product or for the account's switch.
- **Blocking sales without links:** would stop running shops; the creator answers for their terms.
- **Storing a copy of the terms:** the links may lead to any site; the creator keeps the versions.
- **Consent carried in the confirmation link:** the recipient could change it.

## Consequences

- The mailing integration (Phase 4b) sends only to `marketingUserIds`.
- `LeadMagnet` (Phase 4) reuses the same boxes and functions.
- An email typed at a checkout is not verified, so a marketing consent may name somebody else's address (D7). They can switch it off in their account; every marketing email must carry a way out.
- The texts, and D5–D7, should be reviewed by a lawyer before the beta.
