# 0045 — Refunds that fail, and tests on Stripe itself

- Status: Accepted
- Date: 2026-12-30

## Context

PLAN Phase 3 ends with "e2e in Stripe test mode" and a security review before the private beta. The follow-ups of ADR 0037 left three gaps in refunds:

- Refunds of BLIK and Przelewy24 payments are asynchronous: up to 120 minutes and up to 3 business days. Any refund may also fail, sometimes after it succeeded. The panel showed a failed refund as "czeka na potwierdzenie Stripe" for good, and its money stayed reserved.
- Stripe's `charge.refunded` confirmed the panel's oldest waiting refund, which need not be the one Stripe meant.
- The order is locked while Stripe is asked for a refund. Stripe's client waits 80 seconds and tries three times by default.

All e2e tests run against our own stub of Stripe (ADR 0030), so nothing proves that Stripe behaves as the stub does.

## Decision

The developer approved the plan and D1–D4 on 2026-12-30.

**Refunds are matched by Stripe's id.** A `payment_refund` keeps the Stripe refunds made for it (`parts`: id, payment, amount, status), one per payment it takes from. On `charge.refunded`, `refund.updated` and `refund.failed` the job locks the order, lists the payment's refunds from Stripe and brings the order in line with them. A Stripe refund that no panel refund knows was made in Stripe's dashboard. This supersedes the matching described in ADR 0037's implementation notes.

**Only a refund that succeeded counts.** While it is on its way, the order stays as it was and the amount is reserved: the invoice is not corrected and the buyer is not emailed. The amount refunded is the sum of the succeeded refunds, not the charge's `amount_refunded`, because Stripe's documentation does not say what happens to that field when a refund fails.

**A failed refund gives its amount back to the order.**

- The panel shows a message on the order and in its history, and the creator can refund again. Stripe advises paying the buyer another way if it fails again.
- An order that was already "Zwrócone" goes back to "Opłacone" (or to the stopped plan) and the access opens again, unless another refund closed it. The buyer's money did not come back, so what they paid for is theirs.
- A new attempt gets a new idempotency key: with the old one Stripe would repeat the answer about the failed refund.
- A correction the invoicing service already issued stays. The next successful refund of the same amount issues no second one.

**Shorter waits (while an order is locked).** Refunds, and stopping an installment plan with them, wait 10 seconds and try once more. A refund that Stripe made but did not confirm in time is found by its event.

**`pnpm test:stripe` (D1, D2).** The purchase, installments and refunds run in a browser against Stripe's test mode, on a database of their own. It uses the platform's own keys and the Stripe CLI to forward events. The keys come from the git-ignored `.env.stripe-test`; live keys are refused. It is run by hand, not by `local.sh` or CI, because it needs keys and the internet: before the beta and after each update of the `stripe` packages.

## Alternatives considered

- **Counting a refund as soon as Stripe takes it.** Simpler, and right for cards, but a BLIK refund that fails would have closed the access, emailed the buyer and corrected the invoice for nothing.
- **Leaving the access closed after a refund failed.** The creator would have the money and the buyer nothing.
- **The test in CI.** It would need the keys as a secret of a public repository and would fail with Stripe's or the network's trouble.
- **The test through Stripe Connect.** It needs a platform account and its onboarding; it is checked by hand (TC-3-BETA-02).

## Consequences

- Webhooks need two more events, `refund.updated` and `refund.failed`. Without them a refund that is not immediate stays "czeka na potwierdzenie Stripe".
- One migration. Refunds kept before it have no ids; the first event about their payment fills them in. One confirmed over several payments cannot be matched; a later event about it adds a second entry to the history and a second email. No platform sells yet, so this is accepted.
- A coupon's use returned by a whole refund (ADR 0034) is not taken back when that refund fails later.
