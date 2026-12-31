# 0053 — Funnel steps: access, personal coupons and course progress

- Status: Accepted
- Date: 2026-12-31

## Context

The first funnels (ADR 0046, 0050) can tag, wait, ask and offer a sales page. Creators also want to open something to try, give a discount that ends, and follow a student through a course to the next offer. The platform has courses, products, coupons and progress already; the funnel engine only had no way to ask for them.

## Decision

The developer approved D1–D8 on 2026-12-31.

**Give access (D1).** A step gives a course for good or for 1–90 days, or a product for good. Whoever has access goes on unchanged. If it cannot be given (the course is full or gone), the person goes on without it.

- Access for some days is an enrolment with the source `trial`. It takes a seat and opens the course, whose card in the student area says when the access ends, but it is not "having" it: conditions, offers, the goal and the entry of funnels do not count it.
- A purchase during a trial turns the same enrolment into a bought one, and a refund closes it. Access the creator adds replaces a trial in the same way, without the refund.

**Personal coupon (D2).** A step gives a percentage or an amount off everything, all courses, all products or one item, for some hours or days. Everyone gets a random code of their own, bound to their account and good for one order. Another account cannot use it. The Coupons screen shows these codes in a tab of their own, "Z lejków".

**How the code reaches the student (D3).** Their home shows the code, what it is for and until when, with "Użyj", which opens the cart with the code filled in (`/checkout?coupon=<code>`, and `add=<kind>:<address>` for one item). A code opened with nothing to pay waits in the browser for the first item with a price. People with a marketing consent also have the code and its end at the mailing service, in the fields "OpenEduro coupon code" and "OpenEduro coupon valid until". This adds to ADR 0049, D2, which sent only the email address and the name.

**Course progress (D4).** Two new rules: a part of a course is completed (100% is the whole course), and a chosen lesson is completed.

**Wait until (D5).** A step waits until the person has an item, has gone through a part of a course, or has completed a lesson. "Yes" goes on at once when it happens, "no" after 1–90 days without it. The learning module announces each lesson completed for the first time (`enrolments.lesson-completed`), and the funnels look again at that person only.

**Remove a tag (D6).** The opposite of adding one. Nothing happens to a person without the tag.

**An offer without a page.** The page step can also name a course or product itself. It waits as before; the creator's emails lead to the course's or product's own page.

**Editor (D7).** The "+" menu has groups. A new template leads from a completed course to the next one with a coupon. Funnels saved before work unchanged.

**Left out (D8).** Emails of our own, webinars, A/B tests and statistics.

## Alternatives considered

- **One shared code per funnel.** Simpler to show, but it could be passed on, and its end would be the same for everybody.
- **Trial access as a separate table.** It would leave enrolments alone, but every question about access would then have two answers to join.
- **Asking for progress periodically.** No new event, but a scan of all people in funnels, which the job queue avoids (ADR 0046).
- **Emailing the code ourselves.** Creators already write to their students from their mailing service.

## Consequences

- The creator's privacy policy must cover the coupon code sent to the mailing service.
- A platform can have thousands of personal codes, so the Coupons list is now filtered and paged in the database.
- A person who deletes their account loses their unused codes; one used in an order stays with the order. The copy of their data lists their codes.
- An order that takes over a trial shows no "access opened" entry in its history: the access opened earlier, with the trial, and lessons released by days keep counting from then.
- A contact field the mailing service refuses does not hold back the person's tags.
- A trial that ends leaves the progress; buying the course later continues it.
- A funnel that gives a coupon and is then deleted leaves the codes working until their end. "Zakończ teraz" ends one.
- The two contact fields are created at the mailing service with the first code. This was tested against stand-ins, not live accounts.
