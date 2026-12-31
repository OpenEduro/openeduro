# 0049 — Mailing integration

- Status: Accepted
- Date: 2026-12-31

## Context

Creators send newsletters and email series from a mailing service (PLAN Phase 4b). OpenEduro knows who agreed to them (ADR 0042) and its funnels want to tag people there (ADR 0046). The two services PLAN names differ: MailerLite has groups instead of tags, and calls its webhooks again when they fail; ActiveCampaign has tags, subscribes people per list, and never repeats a webhook call.

## Decision

The developer approved D1–D8 on 2026-12-31.

**Who is sent, and what (D1, D2).** Everyone whose marketing consent holds goes to the service as soon as they give it, and those who gave it before when the service is connected. A consent given with an order counts once the order is paid. Only the email address and the name are sent.

**Unsubscribing works both ways (D3, D4).** Withdrawing the consent in OpenEduro unsubscribes the person at the service. Unsubscribing there, or reporting a mailing as spam, withdraws the consent here. Nobody is subscribed again unless they agree again later. For people who were at the service before OpenEduro, the dates decide; without a date, the unsubscription wins. A bounced address keeps its consent and gets no more tags.

**Deleted accounts (D5).** Deleting a student's account also deletes the person at the service.

**Tags (D6).** A funnel's tag is an ActiveCampaign tag or a MailerLite group; both can start the creator's automations. A new condition, "has the tag", asks the service at that moment. There is no "clicked a link" condition: the creator lets the service tag people who click.

**One service per platform (D7).** ActiveCampaign also needs the account's address and one of its lists. After a change of the list people join the new one and stay on the old; a withdrawal takes them off both, and whoever left the old one is not put on the new.

**The module.** `modules/mailing` holds both adapters behind one interface, like invoicing (ADR 0033): plain `fetch`, answers checked with zod, no redirects followed, the key sealed with `ENCRYPTION_KEY`. An ActiveCampaign address is built only from the account's name, at `api-us1.com`. The module depends on no other business module; `@openeduro/app` tells it about consents and paid orders and answers its questions.

**Sending.** `mailing_contact` holds what the service last knew of a person and what it still has to be told. A change only marks the person as due, in the caller's transaction, and queues a job. The job reads what holds now, compares it with the person at the service, and brings the two in line, so repeating it does no harm and changes never overtake each other. One job at a time sends for a platform, which keeps to the service's limit, for up to 30 seconds before other platforms get their turn. No lock is held while the service is asked; only the job's own, untouched transaction stays open, as with invoicing. That a person is being subscribed is recorded before the service is told, so a lost answer never leaves somebody subscribed that OpenEduro does not know of. A refused deletion is repeated until it works. A service that does not answer is asked again later; a refused key stops everything until a new one is saved, and then all that waited is sent.

**Webhooks.** They are registered when the service is connected and signed with HMAC-SHA256. A call only says whom to look at again; what happened is read from the service. Because ActiveCampaign never repeats a call, every change of a person also starts by reading their state there.

**Waiting for an answer in a funnel.** A person at a "has the tag" condition waits until the service answers, usually seconds. After 24 hours without an answer they go on as people without the tag.

**Left out (D8).** Outgoing webhooks and API keys are Phase 7; calendars and meetings are Phase 5.

## Alternatives considered

- **Sending each change as its own job.** Simpler, but a late "subscribe" could overtake a "withdraw", and many jobs at once would exceed the limits.
- **Trusting what a webhook says.** Saves a request, but a repeated or late call would undo a newer consent.
- **Sending only people a funnel tags.** Fewer people at the service, but a creator could not write to everyone who agreed.
- **Bulk imports for the first connection.** Faster for thousands of people, but each service has its own format and reports errors later.

## Consequences

- The creator's privacy policy must name the service; the settings screen says so.
- Disconnecting deletes the key and leaves the people at the service. OpenEduro keeps who was sent, by id only, and passes on withdrawals and deletions once the same account is connected again. Until then, or after a change to another account, the creator handles them at the service.
- A service that cannot reach the platform's address (a local installation) gets no webhook. The screen says that unsubscriptions are then noticed only with the person's next change.
- The first connection sends about one to two people a second, so thousands take up to a few hours, and new changes wait in the same line.
- A person whose data the service refuses is left aside until their next change; the screen shows how many.
- The adapters follow the services' documentation and were tested against stand-ins, not live accounts. To check live: whether a tag added through the API starts an ActiveCampaign automation, whether MailerLite's answer about one person names their groups, accounts at other hosts than `api-us1.com`, and that ActiveCampaign signs a webhook's body as documented.
