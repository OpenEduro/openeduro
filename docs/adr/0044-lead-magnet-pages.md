# 0044 — Lead magnet pages

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 4, screen `LeadMagnet`: a page where a visitor leaves an email and gets a free material. Free products already have this flow in the cart (ADR 0032, D7): limits, an emailed confirmation, the grant and the consents (ADR 0042). A page may name one course or product (ADR 0043). Until now the builder's public pages had no interactive element: they are plain HTML without the panel's interface library or its messages.

## Decision

The developer approved D1–D7 on 2026-12-30.

**What it gives (D1, D2).** A file or bundle priced at 0, chosen as the page's "Kurs lub produkt". The product needs no "lead magnet" mark. A course is never given this way. One page per item, and the product's address leads to it (ADR 0043).

**One block, for pages only.** "Formularz zapisu" (`SignUp`): name, email, the creator's documents and the optional consent to news. Only the button's text is the creator's. The template "Zapis na darmowy materiał" starts with it.

**One claim (D3, D4, D6).** The block calls a server action that runs the same function as the cart (`claimFree`). So the product's setting decides whether an emailed confirmation is needed, the limits are shared with the cart, documents are accepted only when the creator set them, and the answer never tells whether the email has an account. The action reads the price and availability again; the page sends only the product's id and what was typed.

**Closed (D5).** Once the product has a price, is no longer active or is archived, the page stays and says "Zapisy zamknięte" instead of the form. The editor tells the creator that the page needs a product priced at 0.

**The page's language.** The form, the emails and the stored consent text are in the platform's language, like the rest of the page, not in the visitor's. The stored text must be the one that was shown (ADR 0042).

**The form's code.** A small client component in `@openeduro/theme-sdk` with plain elements; its texts come ready from the app through Puck's metadata. It loads as a file of its own, only on pages with the block; the others get a few lines that would fetch it. The server alone checks the fields.

**Left out (D7).** A series of emails after the sign-up: Phase 4b.

## Alternatives considered

- **A button into the cart.** No new code on public pages, but the visitor leaves the page for a cart to get something free, and the mockup has the form on the page.
- **A plain HTML form without a script.** It works without JavaScript, but errors and the answer need a reload and a way to carry them; the cart needs JavaScript already.
- **An own sign-up in the pages module.** It would repeat the limits, the confirmation and the consents, and tie the builder to the shop (ADR 0001).

## Consequences

- The builder's public pages can have an interactive block; each one must keep its code out of the other pages.
- Without JavaScript the form does not send.
- A page left open while the product or the documents change gets a refusal, not a wrong result.
