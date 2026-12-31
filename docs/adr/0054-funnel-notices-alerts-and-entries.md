# 0054 — Funnels: messages, alerts, dates and more ways in

- Status: Accepted
- Date: 2026-12-31
- Amends: 0046 (D5 and D7)

## Context

A funnel could give things and tag people at the creator's mailing service, but not say anything itself. A creator without such a service could not reach a student at all, and nobody told the creator when something needed them. Funnels also opened only with one course or product, could not wait for a date, and could not hand a person over to another funnel.

ADR 0046 (D7) decided that OpenEduro sends no emails of its own from funnels. This changes that, within limits.

## Decision

The developer approved D1–D8 on 2026-12-31.

**Alert the team (D1a).** A step emails the owner and the administrators the creator's text, the person's name and a link to their profile. The first email goes at once. Whatever happens in the next 15 minutes waits and goes in one email, so nothing is lost. One email names up to 500 events; the rest follows in the next.

**Message the student (D1b).** A step has a title, a short text and, if wanted, a button to a course, product or page. "{imię}" stands for the first name and is replaced when the message is shown, so a later change of the name applies.

- The student's home shows it to everybody, consent or not, until they close it or 30 days pass. At most five show at once, the newest first.
- It also goes by email, in the platform's look, if the step says "panel i e-mail" and the person has the marketing consent at that moment, checked again when the email is sent.
- A person gets at most one such email in 24 hours from all funnels together. A message that comes sooner stays in the student area only; it is not emailed later.
- Every email has a link that withdraws the consent, also as the one-click `List-Unsubscribe` header (RFC 8058). The withdrawal reaches the mailing service the same way as one from the account.

**The link needs no sign-in.** The message's random id is the permission, and all it can do is withdraw that one person's consent. Opening the page changes nothing on the server; the page then sends the withdrawal itself, so mail scanners that only fetch links do not unsubscribe people, and people do not need a second click.

**Wait until a date (D2).** A day and hour, or the next chosen weekday, by the platform's clock. A day that has passed keeps nobody. A date is at most a year away.

**Spent at least (D3).** A condition compares the person's paid orders, less refunds, in one currency. Other currencies are not converted.

**Was away (D4).** A condition, and something to wait for: 1–60 days without opening the home of the student area or working on a lesson. Somebody never seen counts from when they entered the funnel. Waiting counts from the entry at the earliest, so a student who comes back after a year to buy something is not told at once that they went quiet.

**Move to another funnel (D5).** The person ends this funnel and enters the other, which must have been published first. The other funnel's own entry is not asked, but its goal, its pause and "once per person" are. If it does not let them in, they are simply done.

**More ways in (D6).** One of up to 10 courses and products, a completed course, the marketing consent, or only people moved from another funnel.

**Editor (D7).** The "+" menu holds the new steps in its groups. A new template reminds a student who went quiet and then tells the creator. Existing funnels are converted by the migration and work unchanged.

**Left out (D8).** Webinars, A/B tests, statistics, quizzes, bookings and email series. Series stay with the creator's mailing service.

## Alternatives considered

- **Emails without the consent.** Texts written by creators are marketing more often than not, and the platform cannot tell. The student area reaches everybody instead.
- **Emailing postponed messages after the 24 hours.** They would arrive out of context, and a busy funnel would build a queue.
- **A signed token in the link.** It would need a secret and an end date, while old emails must keep working. A random id gives the same protection for something that only withdraws.
- **A button to confirm the withdrawal.** Safest with scanners, but it is a second click.
- **One email per alert.** Simple, but importing a hundred students would send a hundred emails.

## Consequences

- The creator is the sender of marketing: their privacy policy must cover it, and the platform's company details in the footer matter.
- Messages are kept after their funnel is deleted, so links in old emails work. They are part of the copy of a person's data and are deleted with the account.
- Alerts are deleted after the next email to the team, and are part of the exports until then. If an email reaches nobody, the job tries again; if only some of the team got it, the others do not.
- Like the platform's other emails, one can arrive twice if the worker stops between sending it and noting that down.
- The unsubscribe page also works while the platform waits for its deletion (ADR 0015), unlike the rest of the student area.
- A scanner that also runs a page's scripts can withdraw a consent. The student sees it in their account and can give it again.
- "Was away" is checked when it could first be true, not by a scan of all people; each visit only moves the next look.
