# Test cases — 3 Students, student detail and the CSV import

Manual checks for the Students and StudentDetail screens of PLAN item 3 "Creator screens" (ADR 0038): the list, adding a student, the detail with accesses, tags and note, the CSV import and export, and students in the panel search.

**Preconditions:**

- `pnpm db:migrate`, then `pnpm db:seed:qa` on the database `openeduro_qa` (see `regression.md`).
- Stripe in test mode and Mailpit, as in `3-payments.md`; the worker running.
- Signed in as `anna@example.com` / `Demo12345!`.
- Each screen is checked at 1440 px and at 390 px wide, in the light and the dark theme.

## TC-3-STU-01 — The students list

**Mockup:** `Students`

**Steps:**

1. On a platform with no students, open Ludzie › Kursanci.
2. On Akademia Anny, open the list; then sign in as Ewa in a private window and reload the list.
3. Switch between Wszyscy, Aktywni, Nieaktywni and Zaległości.
4. Search for part of a name, part of an email, a tag, and "zzz".
5. Press "Eksport CSV" with a search active; open the file in a spreadsheet.
6. Narrow the window to a phone's width; use only the keyboard.

**Expected result:**

- (1) "Brak kursantów" with "Dodaj kursanta".
- (2) Tomasz, Ewa, Jan and Ola, the newest first, and nobody of Studio Bartka; Anna is not listed. After Ewa signs in she is "Aktywny" with "dziś", and the header's count of active students grows by one.
- (3) Each tab shows only its students. "Zaległości" shows only students with an unpaid installment (TC-3-INS-02).
- (4) Each search finds its students; "zzz" shows "Brak wyników dla „zzz”" with "Wyczyść wyszukiwanie".
- (5) Exactly the students found, with Polish letters intact.
- (6) Each student is a card, with no sideways scrolling; every student opens with Enter and the focus is visible.

## TC-3-STU-02 — Adding a student

**Mockup:** `Students` (dialog "Dodaj kursanta")

**Steps:**

1. Press "Dodaj kursanta" and submit the empty dialog.
2. Type `tomasz@example.com`, tags "Nowy Tag!", and tick the confirmation; submit.
3. Add a new person with access to Nawyki w 30 dni, tags "wiosna, żółty" and the email ticked.
4. Add another with "Bez dostępu (tylko kontakt)".

**Expected result:**

- (1) Errors under the name, the email and the confirmation; the focus goes to the first.
- (2) "Kursant z tym e-mailem już jest na liście." and the rule for tags, each under its field.
- (3) The dialog closes with a snackbar; the person is first on the list with 1 product and both tags. One email arrives in the platform's brand, and its link signs them in.
- (4) The person is listed with 0 products. The email checkbox is not offered and no email arrives.

## TC-3-STU-03 — The student detail

**Mockup:** `StudentDetail`

**Steps:**

1. Open Tomasz from the list.
2. Buy a course and an e-book as Tomasz, refund part of one order, and reload.
3. Press "Wyślij e-mail".

**Expected result:**

- (1) Breadcrumbs with a back arrow; email, member since, money spent and last visit; both courses with their progress and end of access. "Zgoda marketingowa" says since when, or "brak" (ADR 0042). There is no section for bookings.
- (2) The orders are listed and lead to their detail; the money spent is what was paid less the refund, with each currency separate.
- (3) The mail program opens with Tomasz's address.

## TC-3-STU-04 — Tags and the private note

**Mockup:** `StudentDetail`

**Steps:**

1. Type a tag with a space inside; save. Correct it and save.
2. Type a note longer than 1000 characters; then a valid one, and save.
3. Change the note and reload the page without saving.
4. Sign in as the student and look through the student area.

**Expected result:**

- (1) The error shows under the field; after the correction the tags are saved and found by the list's search.
- (2) The counter shows n/1000 and the error; the valid note is saved. The hint says who sees the note and not to write health data.
- (3) The browser warns about unsaved changes.
- (4) Tags and note appear nowhere.

## TC-3-STU-05 — Granting and taking away access

**Mockup:** `StudentDetail` (dialog "Przyznaj dostęp")

**Steps:**

1. On Tomasz's page, grant a course he already has; then the bundle, with the email ticked.
2. Take away Nawyki w 30 dni, where Tomasz has 2 lessons done; open it as Tomasz.
3. Grant it again.
4. Look at a course he bought.
5. Take a hand-given course away from Ola, buy it as Ola, then refund it in full.
6. Grant Ewa a course by hand, buy the same course as Ewa, and look at it on her page. Repeat with a product, on its buyers screen.

**Expected result:**

- (1) "Ta osoba ma już ten dostęp." under the field; the bundle and its courses open, with one email and no order or invoice.
- (2) A confirmation first; then the access is shown as ended with the date, and the student area no longer opens the course.
- (3) The course opens with the same 2 lessons done.
- (4) "Odbierz" is not offered, and the page says that a refund closes it.
- (5) The refund closes the course.
- (6) "Odbierz" is not offered in either place. After a full refund it is offered, because the access given by hand stays.

## TC-3-STU-06 — The import: file and preview

**Steps:**

1. Open "Import CSV" and choose, one after another: an image, a file without an email column, a file of 2001 rows, a file with a quote that never closes, and an empty file.
2. Save a list from Polish Excel as "CSV (rozdzielany przecinkami)" with names such as "Łucja Żak", and choose it.
3. Choose a file with a wrong email, the same email twice and a wrong tag.

**Expected result:**

- (1) Each is refused with its own reason, and nothing is imported.
- (2) The semicolons and the Polish letters are read correctly.
- (3) The preview shows how many rows are ready and lists the wrong ones by line with the reason; the rest can still be imported.

## TC-3-STU-07 — The import: running it

**Steps:**

1. Import 120 rows with tags and a course, the welcome email off. Include Tomasz with another name and a new tag. Close the page while it runs, then come back.
2. While an import runs, start another in a second tab.
3. Import 120 new rows with the welcome email on; stop the worker halfway and start it again.
4. Import 5 rows into a course with 2 seats left.
5. Download the refused rows, then close the report.

**Expected result:**

- (1) The email checkbox starts unticked. The progress moves on without the page, and no email arrives. Tomasz keeps his name and his tags, plus the new one.
- (2) Refused: one import at a time.
- (3) Nobody is added twice. Emails arrive about 50 a minute, each after its access is open.
- (4) 2 added and 3 refused with "brak miejsc w kursie", each with its line and email.
- (5) The CSV holds the 3 rows; after closing, the report and its emails are gone.

## TC-3-STU-08 — Students in the panel search

**Mockup:** `SearchResults`

**Steps:**

1. Search the topbar for part of Ewa's name, then her email, then a tag.
2. Search for Karolina, who learns at Studio Bartka.

**Expected result:**

- (1) The group "Kursanci" lists her and leads to her detail.
- (2) No results.

## TC-3-STU-09 — Who may see students

**Steps:**

1. As a member (not an owner or admin), open the list, a student's address, the import and the export's address; search for Ewa.
2. As Anna, open Karolina's detail by her user id, and an id that is not one.

**Expected result:**

- (1) "Not found" for every address, and no students in the search.
- (2) Both show "not found".

## TC-3-STU-10 — English, keyboard and screen reader

**Steps:**

1. Switch the panel to English; repeat TC-3-STU-02 (1), TC-3-STU-05 (1) and TC-3-STU-06 (3).
2. Do the import from start to report with the keyboard only, with a screen reader on.

**Expected result:**

- (1) Every label, status, error, reason and snackbar is in English.
- (2) The file field, the errors and the progress are announced; the focus never gets lost.
