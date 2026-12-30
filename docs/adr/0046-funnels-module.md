# 0046 — Funnels module

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 4b: a funnel takes a person through steps (a page, an action, a wait, a condition, a jump), as in mockup `Funnel`. This decision covers the module that keeps and runs funnels. The mailing integration, the canvas editor with its screens, and analytics with A/B tests follow as items of their own.

Steps take days, so a person's place must survive restarts and repeated jobs. Following anonymous visitors needs an answer about cookies and consent that PLAN leaves to a lawyer.

## Decision

The developer approved D1–D8 on 2026-12-30.

**Who enters (D1).** People with an account, when they buy, claim or are given the course or product the funnel starts with. Those the creator added or imported enter only if the funnel says so. Each person enters a funnel once, only if they got the item after the funnel was first published and still have it. Nobody anonymous is followed, and no cookie is set.

**Steps.** A funnel is stored as one JSON document: its entry, an optional goal, and steps that form a tree, as the canvas draws them. Only "go to" leads elsewhere.

- _Page_ (D2): the person waits until they have what the page gives or sells, up to a number of days (1–90), then goes on. The page's own item is read when needed.
- _Wait_ (D4): hours or days, up to 90 days. Days end at the same hour of the platform's clock. "Working days only" counts Monday to Friday; public holidays are ordinary days.
- _Condition_ (D3): has a course or product, or has the marketing consent.
- _Action_ (D7): adds a tag at the creator's mailing service. OpenEduro sends no series of its own. The engine itself checks the marketing consent before each tag.
- _Goal_ (D5): whoever has it leaves at once, and does not enter with it.

**Drafts and versions (D6).** A draft may be unfinished, and a save from a stale editor is refused. Publishing lists every unfinished step, makes a version, and people finish the version they entered. A paused funnel lets nobody in or on; resuming looks at everybody again. The newest 20 versions are kept, and older ones that somebody went through.

**Running.** `funnel_run` holds a person's place and a count of their steps. A person takes as many steps as they can in one transaction, which also queues the job for when the next one is due. The job names the step count it is for, so a repeated or late job changes nothing. A failing step is tried for most of a day.

**Loops.** A jump that comes back without a wait on the way cannot be published. In any other loop a person is let go after 200 steps.

**Boundaries.** The module depends on no other business module. It asks through `FunnelServices` (has the item, has the consent, what a page gives, the time zone, add a tag), which `@openeduro/app` composes, and the app tells it who got what (`itemReceived`), from the access events of enrolments and products.

**Left out (D8).** Webinar attendance: there is no source for it. A webinar is a sign-up page.

## Alternatives considered

- **Steps as rows with edges.** Easier to query, but every save would rewrite many rows, and a version would copy them all. Nothing asks for single steps.
- **A periodic scan for people whose time has come.** No job per step, but it needs a scheduler over all tenants, which RLS and the job queue avoid (ADR 0010).
- **Following visitors with a cookie from the first page.** It would show drop-off before the sign-up. It waits for the legal answer, with analytics.
- **An own email sender for series.** Deliverability, unsubscribes and templates are a product of their own; creators already use MailerLite or ActiveCampaign.

## Consequences

- Drop-off before the sign-up is not known until analytics.
- Until the mailing integration, a funnel with a tag cannot be published.
- Access that a purchase opens again after it ended is not announced: it lets nobody in, and a page or goal notices it at the step's limit or with the person's next item.
- A bundle announces itself and its courses, not its files: a funnel for its buyers starts with the bundle.
- Nobody enters while the funnel is paused, and they do not enter later. What counts is when the job runs, usually seconds after the purchase.
- If a step's job fails for most of a day, the person stays where they are until the funnel is paused and resumed, or they get another item.
- The worker takes about one step a second, for all platforms together. Resuming a funnel with thousands of people takes hours; the worker's batch size is the first thing to raise.
- The consent is checked when a tag is queued; the mailing integration checks it again when it sends.
