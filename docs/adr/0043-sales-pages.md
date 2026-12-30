# 0043 — Sales pages

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 4, screen `SalesPage`. The builder's pages (ADR 0027) are plain documents: they know no course and no price. Courses and products have simple pages made from their own data (ADR 0041). A creator needs a page of their own design that sells one of them, without copying a price that later changes.

## Decision

The developer approved D1–D7 on 2026-12-30.

**The link (D1, D2).** A page may name one course or product, chosen when it is created or in its settings. Each has at most one page on a platform (a unique constraint). The pages module keeps only the kind and the id and never looks into other modules; `@openeduro/app` checks that the platform has the item and reads it.

**The way to the page (D1).** The page keeps its own address. While it is published, the catalogue's card leads to it and `/courses/<address>` or `/products/<address>` redirects to it, with the query kept. The redirect is temporary (307): once the page is unpublished, the simple page is back.

**Two blocks, for pages only (D3, D4).** "Cena i zakup" (`Offer`) shows the price, promo, installments, access and a button into the cart; "Program" (`Program`) shows the modules and lessons, or what a bundle holds. `Offer` can show another course or product, for variants. The stored document holds no price: the app reads the items on every visit, writes them out in the page's language and passes them to the blocks through Puck's metadata. A change of the price or the program shows at once, without publishing. A page can show at most 12 other items, because every visit reads them; a draft with more is not saved. Lessons do not get these blocks (ADR 0031).

**Not on sale (D5).** The page stays and the block says "Sprzedaż zamknięta" instead of the price and button. The program of a draft or a private course is shown only in the editor and the preview. A block whose item was deleted shows nothing.

**Search engines (D6).** `Course` or `Product` with today's price at the page's address; the item's cover and description where the page has none of its own; one address per item in the sitemap. The page of a draft, or of a course that is not public, is `noindex` and not in the sitemap, and the description and cover of a draft or private item are never used on it.

**Left out (D7).** Reviews, the number of students and consultations.

## Alternatives considered

- **The page served under `/courses/<address>`.** One address, but two kinds of page would share it, and a page's address could no longer be chosen or kept when the course's changes.
- **A permanent redirect.** Browsers remember it, so the course's address would stay broken after unpublishing.
- **Copying the price into the page when it is published.** No reads on a visit, but a page could show a price the cart no longer has. That is misleading, and for promos a legal risk.
- **The pages module depending on courses and products.** Shorter code, but it ties the builder to the shop (ADR 0001).

## Consequences

- A visit to a sales page reads its items from the database; pages without these blocks and without an item cost what they did.
- The name of a draft or private course that a creator links is visible on the published page.
- A page of a course that was deleted stays published until the creator changes it.
