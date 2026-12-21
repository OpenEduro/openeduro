# 0035 — The products panel as a workspace

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

ADR 0032 gave courses and products one creator panel, "Produkty". The panel works, but in the developer's review (2026-12-14) it "looks bad". Four problems came up:

- **Empty and raw.** The list is text only: no images and no context.
- **Hidden options.** Rows have no actions. The editor hides everything behind four tabs, and the status is a select on the last tab.
- **Mobile.** The table scrolls sideways on a phone.
- **Inconsistent.** A course and a product look and edit differently.

The creator should have many options and shortcuts. PLAN 3 "Creator screens" also lists `ProductBuyers`, which the products PR left as a follow-up, together with manual grants.

The developer's decisions (audit and interview, 2026-12-14):

- the list, the editor, the buyers screen and new data fields, all in one PR;
- row actions for courses too;
- a cover image instead of revenue columns;
- an editor of sections with a sidebar;
- archive only, once something has been bought;
- a short and a long description;
- a sale window with times, a promo price and a countdown;
- grant, revoke, resend and CSV on the buyers screen.

## Decision

**The list (`/admin/products`).**

- Every row, course or product, shows its cover (or a placeholder for its kind). Every row has a menu ⋯ with:
  - "Edytuj", "Podgląd" and "Kopiuj link Kup" (`/checkout?add=<kind>:<address>`, on the platform's address);
  - "Duplikuj";
  - the status changes allowed from its state;
  - "Archiwizuj", or "Usuń" when nothing has ever been bought.
- Rows can be selected (on the page shown). The bulk actions are: status change, archive and CSV.
- **The CSV export** covers the selected rows, or the filtered list. Its columns are name, type, status, price, currency, sales, date added and address.
- **Filters**, kept in the address like the type tabs:
  - status, mapped per kind: course draft / published / hidden / private; product draft / active / retired;
  - price: free, paid, lead magnet;
  - "W sprzedaży teraz": for sale at this moment, under the same rule the cart uses;
  - "Zarchiwizowane": archived rows show only under this filter.
- **Saved views.** A creator saves the current filters, sort and type under a name (up to 20 per person per platform), and picks one again from the list's header.
  - A view stores the list's query string, never row data.
  - Saved views are a person's own, not shared with the team.
- **On a phone** the rows become cards (cover, name, type, price, status, ⋯). A filter sheet replaces the filter bar.
- The header shows the count and, on a hosted edition at its limit, the usage ("12 z 25"). Empty type tabs drop their "(0)".

**The product editor (`/admin/products/<id>`).**

- One page of sections, replacing the tabs: Podstawy, Cena, Zawartość, Dostępność.
- A sticky sidebar on wide screens, which becomes the top of the page on narrow ones. It holds:
  - the status with its one main action (Opublikuj / Wycofaj / Przywróć);
  - the "Kup" link with copy, and "Podgląd";
  - sales and the number of buyers, linking to the buyers screen;
  - the sale window's countdown ("Start za 5 h", "W sprzedaży jeszcze 3 dni", "Promocja kończy się za 2 dni");
  - "Duplikuj" and "Archiwizuj" / "Usuń".
- The editor still saves from the sticky bar. The kind stays fixed at creation (ADR 0032).
- **Price section.**
  - A live summary of what a buyer pays: the price, the struck-through price with its percent off, and "3 × 19,67 zł" for installments.
  - A lead magnet fixes the price at 0 and disables the price fields.

**The buyers screen (`/admin/products/<id>/buyers`, mockup `ProductBuyers`).**

- Columns: name, email, date, amount, access. It has search, pages and a CSV export.
- **"Przyznaj dostęp"** takes an email and an optional "send the download link". It creates a `manual` access: no order, no invoice. A bundle's grant also enrols its courses, like a purchase does.
- **"Odbierz dostęp"** works on `manual` and `free` access only. Purchased access is never revoked by hand: a refund closes it (ADR 0032), and the buyer's row links to the order.
- **"Wyślij link ponownie"** re-sends the access email. It is rate-limited per buyer and product.

**Duplicating.**

- A duplicate is a draft named "<name> (kopia)", with a free address that follows it. It keeps the price, descriptions, cover, settings and content: a product's files, a bundle's items, a course's modules, lessons and their content.
- It never copies sales, buyers, access, enrolments, coupons' targets or offers.
- Duplicating creates a course or a product. It awaits the `UsageGate` first, in the same transaction (invariant 9), and is refused at a hosted edition's limit like "+ Nowy".
- Row actions that need an answer open a dialog (CLAUDE.md, lists): duplicate, delete, a bulk status change, grant and revoke. On success the dialog closes and a snackbar appears. "Kopiuj link Kup" copies at once and confirms with a snackbar.
- **Stored media are shared, as a course copy already shares them (ADR 0025).**
  - A course's duplicate is the existing course copy (`createCourse` with `start: 'copy'`). Its cover joins the media that `releaseMedia` counts.
  - A product's duplicate references the same files and cover. Removing a file or a cover discards it only when no product uses it any more. That count runs under the products' own advisory lock per platform, as courses do.
  - The duplicate opens at once, with nothing copied in storage and no video copied at the video provider.

**Archive and delete.**

- An archived course or product cannot be bought, keeps all existing access, and shows only under "Zarchiwizowane". "Przywróć" brings it back as it was. The archive is an `archivedAt` column on `course` and `product`, separate from the status.
- **"Usuń" is offered only when nothing was ever bought:** no order of any state, no access, no enrolment from a purchase.
  - It is refused while a bundle, a coupon's targets or an offer still names the item, and the refusal names them.
  - The confirmation asks for the item's name.
  - Deleting discards the item's stored files.

**New data.**

- **Cover.** `product.coverFileId` and `course.coverFileId`, files of purpose `image` (public under `/media`, ADR 0027): JPG, PNG or WebP, up to 10 MB. The panel shows a cropped thumbnail. The storefront and product pages use the cover when they arrive (PLAN 3 "Student and public screens").
- **Descriptions.**
  - The existing `description` becomes the short description (500 characters, used by the catalog and the checkout).
  - A new `longDescription` holds rich text: paragraphs, headings H2–H3, bold, italic, lists and links. It is edited with tiptap and stored as HTML that has passed the builder's rich text allowlist (`sanitizeRichTextHtml`, ADR 0022) with its `headings` option, which also keeps H2 and H3; the builder's own rich text stays without them. It is sanitised on save and rendered only from the sanitised copy.
  - Courses get the same field.
- **Sale window with times.** `saleStartsAt` and `saleEndsAt` are already timestamps. The editor now sets a date and a time in the platform's time zone and names that zone.
- **Promo price (products).**
  - `promoAmount`, `promoStartsAt` and `promoEndsAt`. The promo price applies only inside its window, which must lie inside the sale window when one is set.
  - The promo is in the product's currency, below the regular price and above 0. A free product has no promo.
  - Inside the window, the catalog and the cart sell the product at the promo price, and the regular price shows struck through, unless a higher "compare at" price is set.
  - Coupons apply on top of the promo price (ADR 0034).
  - The price is read when the payment starts (ADR 0032), so a promo that ends while the cart is open shows the new price before paying.
  - Installments split the price that applies.

**Where the code lives.**

- **products module:**
  - the new columns, archive, delete, duplicate and promo pricing in `productSale`;
  - the `catalog_view` table (RLS, per person);
  - the buyers' list, grant, revoke and resend.
- **courses module:** cover, long description, archive, delete and duplicate.
- **`@openeduro/app`:**
  - filters and bulk actions in `catalogList`;
  - CSV of the list;
  - the duplicate job's composition;
  - the checks before a delete (coupons, offers, bundles, payments).
- The list still merges both modules in memory (ADR 0032).

## Alternatives considered

- **Keeping the tabs and adding a sidebar:** less work, but options stay hidden, which was the main complaint.
- **A step-by-step wizard for new products:** creating stays two fields long; the work is in editing.
- **Revenue and 30-day columns:** the developer chose a cover only; revenue lives in Orders.
- **Copying stored files for duplicates:** each copy independent, but a job, a "copying" state, twice the storage, and no way to copy a video at Bunny. The developer chose shared files with counting, as ADR 0025 does for courses.
- **Duplicating without media:** fast, but a course copy without its videos is not a copy.
- **Hard delete always, with a typed confirmation:** buyers would lose what they paid for.
- **The promo as the existing sale window:** that window decides whether a product can be bought at all, and a promo needs its own.
- **Saved views in the browser:** lost on another device, and invisible to the person on a new login.

## Consequences

- **Migrations:** `product` gets `cover_file_id`, `long_description`, `archived_at`, `promo_amount`, `promo_starts_at` and `promo_ends_at`. `course` gets `cover_file_id`, `long_description` and `archived_at`. A new `catalog_view` table.
- A duplicate takes no extra storage. A file removed from one product stays in storage while another product still uses it.
- An archived item still appears in orders, invoices and the data export.
- The product's price shown anywhere comes from `productSale`, which now knows the promo; payments are unchanged.
- The long description is stored now; no public page shows it until the storefront and product pages.
- Courses get no promo price in this change.
- A bundle given by hand also enrols its courses by hand; revoking the bundle later leaves those enrolments, which the course's students screen removes.
- Manual grants can skip their email: `products.access-granted` carries `notify` (jobs queued before default to sending).

## Implementation notes (2026-12-14)

Where the shipped change differs from the text above:

- **Selection is per page.** "Every row of the filter" was not built: the bulk bar acts on the page's selected rows. The header's "Eksport CSV" still exports the whole filter. The list shows 20 rows a page (was 5).
- **Rich text uses tiptap's single extensions** (document, paragraph, text, hard break, headings 2–3, bold, italic, lists, link) at 3.35.1, not `@tiptap/starter-kit`: the editor allows only what the allowlist keeps.
- **From the code review:**
  - A cover's upload is completed or aborted only with the ticket its start returned (the file id sealed for the platform), so no other pending image of the platform can become a cover.
  - Deleting a lead magnet is refused (`has-buyers`) while an emailed claim can still be confirmed.
  - A delete and the writers that could name the item run one after another: bundle saves (`lockBundles`), enrolments and purchases (the course's lock, taken before the course is read) and prerequisites. A writer that waited finds the item gone.
  - A promo at or above the price is ignored when pricing.
  - Grants by hand are limited to 50 an hour per platform; the buyers screen is for owners and admins.
