# 0031 — Lesson content in the page builder

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

PLAN 2.3c gives lessons their content: text lessons consist of it, video and audio lessons show it under the player (mockups `LessonEditor` card "Treść", `Lesson` and `LessonMobile` section "O lekcji"). PLAN asks for a builder document per lesson, validated by the shared `@openeduro/page-document` package of the pages module (ADR 0026, 0027). Unlike a page, a lesson is private: only students with access and the platform's own people may see it (CLAUDE.md invariant 11), and it is shown inside the student area, not as a page of its own.

## Decision

**One builder, two variants** (developer's decision after weighing a copy of the builder):

- Lessons use the same editor (`apps/web/page-builder`) and document format (`@openeduro/page-document`) as pages. The editor and its render configuration take one opt-in parameter, `variant: 'page' | 'lesson'`, defaulting to `'page'`; pages are unchanged.
- The lesson variant: the root keeps only `classes` and `css` (no title, description, sharing image or `noindex`: a lesson is never indexed); the root renders a `div.oe-page`, because the student area already has the page's `main`; headings start at h2, as h1 is the lesson's title; only an explicit list of blocks (`LESSON_BLOCK_TYPES`, today's 11), so a block added for pages later (a buy button, a lead form) does not appear in lessons by itself.
- **The Theme SDK move of the builder (Phase 4) must keep the lesson variant** (root `div.oe-page`, headings from h2, no search engine root fields, the lessons' block list).

**Storage and saving** (module `@openeduro/courses`):

- A lesson stores one document, its stylesheet compiled at save time, a revision and when it was saved. The content is live as soon as it is saved, like the lesson's other fields: whether students see it is decided by the course's publishing. Lessons have no drafts, versions or history (pages do).
- The full-screen editor saves on every change (autosave). A save names the revision it started from; a stale one is refused, so two open tabs cannot overwrite each other silently.
- Root fields outside the lesson's list are dropped before validation (as the validator drops unknown props); an h1 heading or a block outside the list is refused with its path.
- A course with a text lesson that has no content (no document, or one whose blocks show nothing: only containers, dividers or blank text) is not published; the refusal names the lessons to fill. The document's own limits apply, not the 20,000 characters of the mockup's text field.
- Copying a course copies the content (revision reset) and shares its images; the data export carries each lesson's document and image ids (the stylesheet is derived from the document).

**Images:**

- A lesson's images are files of their own purpose, `lesson-image`, recorded per lesson (`course_lesson_image`). The public `/media/<tenant>/<file>` route serves page images only, so a lesson image never becomes public by its id, and a lesson refuses page images.
- `/learn/media/<lesson>/<file>` checks who asks and redirects to a signed link that lives 5 minutes (not cached): a student needs the lesson to be available to them (the same rule as opening the lesson: enrolment, published course, access, prerequisite, release); the platform's own people see it, so the editor shows images the same way. Everything else is a 404.
- Deleting a lesson or module discards its images like its files; the last lesson using a shared image discards it.

**Isolation in the student area** (ADR 0026's condition for custom CSS): the content's `div.oe-page` sits in a wrapper with `contain: paint`, which the creator's CSS cannot reach (it is scoped inside `.oe-page`), so the creator's `position: fixed` cannot cover the student area, and the student header is drawn above it. The wrapper's few pixels of padding keep focus rings at the content's edge visible. The content's headings default to a scale below the lesson's title (h2 20px down to 16px), set only through the variable the base look sizes headings with, so the creator's own sizes win; the lesson editor's preview uses the same scale.

**Onboarding** (ADR 0014): an optional step "Pierwszy kurs" after the invoice data and "Płatności" (ADR 0030) offers a video course (the video template) or an empty course, with a name of 3–120 characters; the course address comes from the name. The end screen opens the created course. The certificate course and the student import wait for their phases.

## Alternatives considered

- **A copy of the builder for lessons:** independent of pages, but two editors of about 6,000 lines each, and every accessibility, security (HTML and CSS sanitizing) or Puck fix made twice. Rejected by the developer.
- **A simple rich-text field (the mockup's "Treść lekcji"):** less to build, but lessons would lose the layout, styles and blocks creators already know from pages, and PLAN asks for the builder.
- **Lesson images public like page images:** simpler and cacheable, but paid content would be readable by anyone with the link (invariant 11).
- **Lesson versions like pages:** pages are public and need a draft; a lesson's visibility is the course's.

## Consequences

- Changes to the shared builder or document format reach lessons too; the lessons' block list and tests catch blocks and format changes that do not fit them.
- Every view of a lesson image asks the server first and is not cached by the browser between links.
- Images uploaded but removed from the content stay with their lesson until it is deleted, as with pages.
- Free previews of lessons for visitors without an account are not covered (neither are other lesson parts in 2.3b).
