# 0027 — Pages module

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

The page builder was grown in the `/dev` prototype without saving (PLAN 1.9 and 1.10, ADR 0019, 0020, 0022, 0024 and 0026). Phase 4's pages module stores pages, publishes them and serves them to visitors. The earlier ADRs left it conditions:

- validate the page's structure on save (ADR 0019);
- keep style values the editor does not know (ADR 0020);
- move the prototype's code into the module and the Theme SDK (ADR 0019);
- give public pages their own minimal root layout with the page's `lang` (ADR 0019);
- compile custom CSS once, not on every visit (ADR 0026).

The developer decided six points while planning:

1. The page's document code goes to a package, not into the module.
2. The draft is saved automatically, and publishing makes a version.
3. The image block comes with this item.
4. `Course` structured data waits for `SalesPage`.
5. Pages have addresses of up to three segments, some of which are reserved.
6. `/dev/builder` stays as a sandbox.

Serving pages on the platform's address needs the student area's host resolution (PLAN 2.3, built in parallel); the developer decided that the public route waits for it, and it was added once 2.3a was merged.

## Decision

**`@openeduro/page-document` (package).**

- **What it holds:** the browser-safe code of a page's document, which the editor, the pages module and lessons (2.3) all use:
  - the style model, its grammars and the stylesheet compiler (`styles/*`);
  - the custom CSS sanitizer and classes;
  - rich text, content checks, the walk, the heading outline and table edits.
- **Why a package:** a module never depends on another module's internals, and lessons store the same documents as pages.
- **Imports:** by path (`@openeduro/page-document/styles/compile`), so a public page imports only what it renders.
- **What stays in `apps/web/page-builder`:** the blocks' React rendering and the editor. They move to the Theme SDK with its PLAN item.

**`validateDocument` (on every save).**

- **Refused:**
  - anything that is not a page, or Puck's legacy zones;
  - unknown block types, checked as own properties, so `constructor` is refused;
  - slots that are not lists;
  - ids that do not fit a selector (`[A-Za-z0-9_-]{1,64}`), or ids used twice;
  - values of the wrong kind (zod schemas per block and for the root);
  - pages past the limits: 1,000,000 bytes as JSON in UTF-8 (as it travels), 2000 blocks, 12 levels.
- **Normalized:** unknown props are dropped and a missing slot starts empty.
- **Kept:** style values are kept as they are (ADR 0020); the compiler writes only checked values.
- **Problems** carry their path (`content.0.props.items.1`) and are capped at 20.

**Storage (`@openeduro/pages`).** Three tables, each with `tenant_id` and RLS:

- `page`:
  - its name, its address (unique on the platform) and its draft;
  - `revision`, which counts the draft's saves;
  - the published version and the revision it published, so a later save shows "changes not published".
- `page_version`:
  - a published draft, numbered, with its stylesheet compiled at publication, so a visit never parses the page's CSS (ADR 0026);
  - the newest 20 are kept.
- `page_image`: the images uploaded for a page.

**Saving and publishing.**

- **Autosave.** The builder saves the draft 1.5 seconds after a change, one request at a time, with the revision it loaded.
  - A save from a stale editor (another tab) is refused (`conflict`, under a row lock). The editor stops saving and asks to load the page again, so it never overwrites the other save.
  - When the answer to a save was lost (the network failed after the server committed), a later `conflict` is first checked against the server's draft; if that is the lost save, the editor takes its revision and saves again.
  - A draft the server refuses as it is (`invalid-document`, `invalid-image`) says why; it is not sent again until it changes, and X may leave it.
  - A failed save keeps the change and offers "Spróbuj ponownie". X and the preview wait for the save: the editor stays open, and the preview is not opened, while changes are not saved.
- **Publishing** checks the draft again, compiles its stylesheet and makes a version. It answers with the revision it published, so a save that ends while publishing still shows "changes not published". A draft already published as it is (another tab, a repeated request) makes no new version.
- **Unpublishing** takes the page off its address and keeps its versions.
- **A version is restored** into the draft, as a new save; the live page changes only when it is published.

**Templates.** A new page starts blank, as a sales page (a header with a button, benefits, frequently asked questions) or as "About me".

- The text is in the platform's language.
- Buttons start without an address, so a page published as it is shows no dead link (ADR 0019).
- Every template passes `validateDocument` and has one `h1` (tests).

**Addresses.**

- A page's address is `/` or up to three segments of lower-case letters, digits and inner hyphens, at most 60 characters each.
- First segments the app serves on the platform's address are reserved:
  - the panel, the API and sign-in;
  - the student area's `courses` and `learn`, agreed with 2.3;
  - `media`, `preview` and `icon`.

**Images.**

- **Upload.** A new purpose of the files module, `image`:
  - JPEG, PNG or WebP, at most 10 MB, 20,000 px a side and 50 million pixels (visitors' browsers decode it whole);
  - its size is read from its header (JPEG frames after EXIF, turned by its EXIF orientation as browsers show it; the three WebP forms);
  - never SVG on a public page.
- **Ownership.** An uploaded image becomes one of its page's images (`page_image`), and a page may show only its own images.
  - Their size is taken from the file, not from the editor.
  - An image stays while its page exists, even when neither the draft nor a version shows it, so undo and a restored version always find it.
  - Deleting the page discards the images no other page has, under a per-platform lock.
- **Serving** at `GET /media/<tenant>/<file>`:
  - public by design, since a published page shows its images to anyone;
  - only ready page images, never another file of the platform;
  - `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`;
  - cached for a year (a new image is a new file).
- **The tenant is in the path,** so images work in the editor, the preview and the public page without host resolution.
- **The block.** `Image` renders an `img` with its `alt` (empty only when marked decorative), its width and height, `loading="lazy"` and `decoding="async"`.
  - Its address comes through Puck's render metadata (`mediaBase`).
  - The page's sharing image (Open Graph) is a root field, as are the search engine title, description and `noindex`.

**Screens.**

- **`PagesList` (`/admin/pages`):**
  - search by name or address, and pages of five;
  - a new page in a dialog (name, address, template), which opens the builder;
  - settings (name, address) in a dialog;
  - deletion after a confirmation that says when the page is published.
- **`Builder` (`/admin/pages/<id>/edit`):**
  - a full-screen editor outside the panel's shell;
  - Puck's top bar keeps the page's name and address;
  - its actions are the save state ("Zapisano 12 s temu"), the version history, the preview, publish or "Opublikuj zmiany", unpublish and X to close (which saves first).
- **Preview (`/admin/pages/<id>/preview`):** the saved draft rendered as visitors will get it, `noindex`.

**Root layouts.**

- The app's routes move into a `(core)` group with the existing root layout.
- Pages built with the builder render in a `(site)` group whose root layout sits at the route. It has the platform's `lang`, the design tokens and the blocks' base look, but no panel styles, Tailwind or messages.
- A catch-all in `(core)` renders addresses no route has through the app's layout, as there is no layout above both groups.

**Search engines.** Pure functions (`lib/page-seo.ts`), rendered by the public route:

- the title, description and canonical address;
- Open Graph with the sharing image; `noindex` (links still followed);
- JSON-LD: the page, the site and the creator, plus `FAQPage` from expandable sections (ADR 0022). It is escaped so creator text cannot end its script.
- a sitemap of indexable published pages, and robots rules.

`Course` structured data waits for `SalesPage`, where a page is tied to a course.

## Alternatives considered

- **The document code inside the pages module:** lessons (2.3) would depend on the pages module.
- **A Save button instead of autosave:** the mockup shows "Zapisano 12 s temu", and losing a builder session's work is costly.
- **Images released as soon as no draft or version shows them:** undo or restoring a version would then point at a discarded file.
- **Image addresses resolved from the host or the session:** they would not work in the editor and the public page alike before host resolution exists.
- **Signed redirects to storage for images:** the address would change on every visit, defeating caches.
- **One root layout deciding by the request:** CSS imported by a layout applies to everything below it, so public pages would load the panel's styles.
- **Next.js's `global-not-found`:** still experimental in Next.js 16.

## Consequences

- **Public serving** (added once 2.3a's host resolution was merged):
  - The proxy rewrites a platform's address (`<address>.<PLATFORM_DOMAIN>/<path>`) to the internal `_site` segment. The app's own first segments (the reserved ones, `_next`) and files other than `robots.txt` and `sitemap.xml` are left alone. With `PLATFORM_DOMAIN` set, the app's own host is not rewritten. Without it, platforms have no addresses of their own (a self-hosted installation on one domain), and the app's own host serves the installation's only platform's pages, as it serves its student area (ADR 0028).
  - The segment itself is never served: asked for directly, however its name is encoded (`%5Fsite`), on any host, it is not found.
  - The site finds its platform the way the student area does (`auth.platformOfHost`). A platform waiting for its deletion serves no pages (ADR 0015).
  - Without a page at `/`, the address opens the student area (`/learn`).
  - The ADR 0026 condition holds there: the site's document has nothing of the platform outside `.oe-page`.
- **Accepted after the security review:**
  - **A page image stays in caches for a year.** This holds after its page is unpublished or deleted, and for an image uploaded but never shown. Its address is an unguessable id, and the creator chose to upload it.
  - **The media route has no rate limit of its own.** It is one tenant query and one storage read per request; a CDN or proxy in front limits it.
  - **Members who are not owners or admins can open the builder and the preview** (they save nothing), as with the lesson editor's media in 2.1 and 2.2.
- **Load of public pages:** every visit reads the platform by its host, then the page, with no cache of its own. A cache with a short lifetime, and `Cache-Control` with `Vary: Host` for a CDN, come when traffic needs them; a closed platform's pages would then disappear only once the cache expires.
- **Theme SDK (PLAN 4):** the blocks and the editor move from `apps/web/page-builder` into it; the colours of `builder.css` become the creator's theme.
- **Lessons (2.3)** store their content as documents of `@openeduro/page-document`, checked with `validateDocument`.
- **Orphaned uploads.** An image uploaded but never saved into a page is kept until its page is deleted (it is the page's from its upload). Unfinished uploads stay until a clean-up job exists (ADR 0025).
- **Request size.** A draft travels in a server action. A page's JSON may reach 1,000,000 bytes, more than the default 1 MB request once the action encodes its arguments, so server actions take up to 2 MB.
- **Future work:**
  - a Content Security Policy for public pages needs a hash or nonce for the page's stylesheet and its JSON-LD;
  - responsive image sizes (`srcset`) with an image optimizer;
  - analytics for the list's "Wejścia (30 dni)" column (Phase 4b);
  - the theme column with the Theme SDK.
