# 0038 — Students, student detail and the CSV import

- **Status:** Accepted
- **Date:** 2026-12-25

## Context

PLAN 3 "Creator screens" includes `Students` and `StudentDetail` (mockups of the same names), students in the panel search, and the CSV student import moved here from 2.3. The mockups show:

- a list with tabs (Wszyscy, Aktywni, Nieaktywni, Zaległości), a search by name, email and tag, a CSV import and export, and a dialog "Dodaj kursanta";
- columns for the name, email, number of products, money spent, tags, last activity and status;
- a detail page with the person's data, accesses with progress, orders, bookings, tags and a private note, and a dialog "Przyznaj dostęp".

What exists today:

- A student is a member of the platform with the role `student`. Names and emails live in the `auth` schema, everything else in the modules' tables, which hold user ids only (ADR 0028). No SQL query can join the two.
- Course access is in enrolments, product access in products, money in payments. Purchased access follows the orders (ADR 0030, 0037).
- `student_activity` records the months in which a student used the student area, without a date.
- An enrolment whose access ended refuses a new one (`already-enrolled`), and nothing ends a course access given by hand.

## Decision

**A new module `@openeduro/students`** keeps what the creator records about a student: tags, a private note, and imports. It stores user ids; the only personal data is in the rows of an import that still wait or were refused. `@openeduro/app` composes the screens from this module, auth, enrolments, products and payments.

**Who sees students** (developer's decision): owners and admins only, as with orders. This covers both screens, the CSV files, the import and the search results. A member gets "not found", and the search shows them no students.

**Students list** (`/admin/students`, Ludzie › Kursanci):

- It lists members with the role `student`, the newest first, 20 a page. People of the team who also learn stay in the course's own list.
- The header gives the number of students and of those active this month.
- Tabs: Wszyscy, Aktywni, Nieaktywni. "Zaległości" comes with `Subscriptions` (developer's decision).
- **Active** (developer's decision): signed in or learned this month. The month is the UTC month of `activeStudents`, so the header, the tab and the hosted edition's count agree.
- "Ostatnio" is the last visit to the student area: `student_activity` gains `last_seen_at`. Rows written before this change show the last learning activity, or "—".
- "Produkty" counts the courses and products whose access lasts. "Wydał(a)" is what Stripe took less refunds, for each currency separately.
- The search matches the name, email or a tag.
- "Eksport CSV" writes the whole filtered list.
- **How a page is read:** the modules answer which user ids match the tab and the tags; auth filters, counts and pages the members by those ids and the text; the modules then fill in the page's rows by id. Each step is one query, whatever the number of students.

**Adding a student:** name, email, access to one course or product or "Bez dostępu (tylko kontakt)", tags, and a required confirmation that the person agreed to be contacted.

- The confirmation is a safeguard for the creator. It is not stored and is not a marketing consent, which is its own PLAN item.
- An email already on the list is refused under the field.
- The access email is offered only with an access, and is ticked by default. Without an access nothing is sent.
- A new account gets the typed name. An existing account keeps its own (ADR 0028).

**Student detail** (`/admin/students/<user id>`):

- **Data:** email, member since, money spent, last visit. "Wyślij e-mail" is a `mailto:` link (developer's decision).
- **Accesses:** courses with progress, products, and accesses that ended, with the date.
- **Orders:** the person's orders, each linked to its detail. Abandoned checkouts are left out, as in the orders list.
- **Tags and note:** one form with a save bar.
  - Tags: lower-case letters (Polish ones too), digits and hyphens; up to 20 tags of 40 characters. The mockup's pattern has no Polish letters, although its own sample data does.
  - Note: up to 1000 characters, with the hint not to write health data (CLAUDE.md, invariant 10).
- Bookings (Phase 5), the marketing consent and deleting a student (GDPR) are outside this change (developer's decision).

**Granting and taking away access:**

- "Przyznaj dostęp" gives a course or product without an end, with no order or invoice. A bundle opens its courses too, as today.
- A course whose access ended can be granted again: the same enrolment reopens and keeps its progress. `already-enrolled` then means access that lasts. The course's own add dialog gains this too.
- "Odbierz" ends access given by hand or for free, after a confirmation. Progress is kept.
- **Purchased access is never taken away by hand** (developer's decision); only a refund closes it. The stored source is not enough to tell: someone given a course by hand who then buys it keeps the source `manual`. So the app also asks payments whether an order still pays for the item, on its own or in a bundle, and refuses if one does. The product's buyers screen (ADR 0035) uses the same check, which closes the same gap there.

**CSV import** (`/admin/students/import`):

- **File:** up to 2000 rows and 500 KB; the columns `email` (required), `name` and `tags`, recognised by Polish or English headers. Commas or semicolons separate the columns, and the text is UTF-8 or Windows-1250 (what Polish Excel saves). Other columns are ignored.
- **For the whole file:** one course or product, or no access (developer's decision); the welcome email, off by default (developer's decision); the same confirmation as when adding one student.
- **Preview first:** the browser reads the file and shows how many rows are ready and which are wrong, by line, with the reason. Wrong rows are skipped, and the rest can be imported. The server reads the file again with the same code and trusts nothing from the preview.
- **An existing student** (developer's decision) gets the tags added to their own and the access. Their name does not change. An access that lasts is left as it is and counts as done.
- **Runs in the worker.** The rows are kept in a tenant table and the event carries only the import's id (ADR 0010). A job handles 50 rows and queues the next batch. A batch is one transaction, so a retried job repeats it whole and leaves nothing done twice. The page shows the progress and can be closed.
- **Welcome emails go once each access is open**, 50 a minute, so that a large import does not harm the sender's reputation. Each email is a job of its own, queued with a delay, so a retry repeats that one only.
- **One import at a time** for each platform.
- **Report:** added, updated and refused rows, the refused ones with line, email and reason (e.g. the course is full), and a CSV of them to correct.
- **Personal data:** a row loses its email, name and tags once it is done. Refused rows stay until the creator closes the report or starts another import.

**Panel search:** the search page adds the group "Kursanci" for owners and admins, matched by name, email and tag. It is composed in the app, not through a module's `search`: that contract knows neither the accounts nor the role of the person asking.

**Data export:** the platform's JSON gains every student with tags and note, including those with no course.

## Alternatives considered

- **Copying names and emails into a tenant table**, so that one query serves the list: simpler paging, but a second copy of personal data to keep in step with accounts that several platforms may share.
- **Letting the application role read the `auth` schema:** joins would work, but `auth` has no tenant RLS, so one missing filter would show another platform's people.
- **Tags and notes in enrolments:** no new module, but a contact without a course has no enrolment, and notes have nothing to do with learning.
- **Importing inside the request:** 2000 accounts and accesses take too long for one request, and a dropped connection would leave no record of what was done.
- **A CSV parsing package:** the format needed is small (quotes, two separators), and the same code must run in the browser and on the server.

## Consequences

- New tables `student_profile`, `student_import` and `student_import_row`, with RLS and isolation tests; a column `last_seen_at` on `student_activity`; an index on the orders' buyer; new job queues. After merging: `pnpm db:migrate` and a worker restart.
- The ids of the matching students are passed between queries. That is fine for thousands of students on a platform; tens of thousands would need another look.
- **Accepted for now:** in a hosted edition a creator who adds an address sees the name its account already has (ADR 0028). An import makes this possible for 2000 addresses at once. The open-source app has one platform, so it is not affected. A hosted edition should settle this before it offers the import.
- An import can be started only by an owner or admin. Accounts it creates stay when the access is refused, as when adding one student (ADR 0028).

## Implementation notes

- **Upper case in tags** is lowered on saving, not refused; other wrong characters are.
- **A stalled import:** one that has not moved for 60 minutes is shown as stopped and can be closed, so a lost job never blocks the platform's next import. Importing the same file again adds nobody twice.
- **Accounts and the batch's transaction:** accounts are made in the `auth` schema, outside the tenant transaction. A batch that is rolled back leaves them, and the retry finds and uses them.
- **Emails of an import** are queued with each batch, not after the last one, so an import that stops for good has written to everyone it gave access.
- **A purchase that reopens ended access makes it a purchase's**, so its refund closes it. Before, access given by hand, ended and then bought stayed open after the refund.
- **What an order pays for:** a course sold for a number of days only as long as they last; a product also through a bundle.
- **Rate limits:** adding a student and granting access share the limit of the products' buyers screen, 50 an hour for each platform; an import can be started 10 times an hour and email 2000 people an hour. All are counted per web process.
- **Links:** the names in a course's "Kursanci" tab and the buyer on an order lead to the student's page, for owners and admins, when the person is a student of the platform.
- **The unsaved-changes warning** is the browser's, on reload and on closing the tab, as on the panel's other forms.
