# 0051 — Selling with a platform's own Stripe test keys

- **Status:** Accepted (developer's decision, 2026-12-31). Adds to [ADR 0030](0030-payments-stripe-connect.md).
- **Date:** 2026-12-31

## Context

A platform sells once Stripe reports its account as active (`charges_enabled`, active capabilities). Stripe does not report that for the account of a sandbox: the capabilities are `pending` and later `inactive`, although test payments work, and an account cannot activate itself through the API. A creator who pasted a sandbox's test keys saw "Wymaga działania w Stripe" and could not try a sale, and `pnpm test:stripe` (ADR 0045) could not run.

## Decision

- **With the platform's own test keys** (`sk_test_`, `pk_test_`) and the business details submitted, an account Stripe has not activated counts as connected, and every method it asked for as active. Once Stripe activates an account, its report decides.
- **Live keys and Stripe Connect are unchanged:** Stripe's report decides.
- **The panel says so:** "Połączono · tryb testowy" and that no money arrives, instead of "wypłaty aktywne".

## Alternatives considered

- **Activating the sandbox in Stripe.** Its documentation describes no way to do it.
- **Only bending the test** (a proxy that changes Stripe's answer). Rejected: creators would still not be able to try a sale.

## Consequences

- On a platform with test keys anyone can "buy" with a test card and get access. This was already so with an activated account's test keys; the panel now warns.
- A test sale issues a document like any sale. The panel tells the creator to disconnect the invoicing service while testing.
- A method that Stripe refuses in a test shows as active until the sale; the checkout then fails.
