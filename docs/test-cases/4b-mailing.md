# Mailing integration (PLAN Phase 4b, ADR 0048)

Automated counterpart: `apps/web/e2e/mailing.spec.ts`. The cases below need a real test account at the service. Webhooks need a public HTTPS address; without one, the settings screen says that unsubscriptions are noticed later.

## TC-4B-MAIL-01 — Connecting MailerLite

**Preconditions:** a MailerLite test account with an API key; you own the platform; a student has the marketing consent.

1. Open Ustawienia → Integracje, choose "MailerLite", press "Połącz" with an empty key. → "Wklej klucz API, aby połączyć." under the field, which has the focus.
2. Paste a wrong key, press "Testuj połączenie". → The key is refused under the field.
3. Paste the right key, press "Testuj połączenie". → "✓ Połączenie działa" with the number of subscribers, the same as in MailerLite.
4. Press "Połącz". → "Połączono: MailerLite". The key is nowhere on the page.
5. Reload after a minute. → The number of people on the list is the number of students with the consent, and they are in MailerLite with their email and name only.

## TC-4B-MAIL-02 — Connecting ActiveCampaign

**Preconditions:** an ActiveCampaign test account with two lists.

1. Choose "ActiveCampaign", enter the account's address (Settings → Developer) and key, press "Testuj połączenie". → The account's lists can be chosen.
2. Choose a list, press "Połącz". → "Połączono: ActiveCampaign" with the account and the list; the people with the consent are on that list.
3. Press "Zmień dane dostępu", change the address to another account and leave the key empty, press "Testuj połączenie". → The key is required: the saved one is not sent to another account.

## TC-4B-MAIL-03 — Consent and unsubscribing

**Preconditions:** a connected service, the platform at a public address.

1. As a student, tick "nowości i oferty" in the account settings. → Within a minute the student is subscribed at the service.
2. Untick it. → The student is unsubscribed at the service.
3. Tick it again. → Subscribed again.
4. Send a test mailing and unsubscribe with its link. → Within a minute the student's box here is not ticked, and the student is not in the "Zgoda marketingowa" tab.
5. Buy something with the consent ticked, but do not pay. → The buyer is not at the service. Pay. → They are.

## TC-4B-MAIL-04 — Tags start the creator's automations

**Preconditions:** a connected service with an automation that starts when somebody gets the tag (ActiveCampaign) or joins the group (MailerLite) "test-openeduro". Funnels have no screen yet, so a developer publishes one that adds the tag and then asks for the tag "test-klik".

1. As a student with the consent, get the item the funnel starts with. → The tag or group is there within a minute, and the automation starts.
2. Give the student "test-klik" at the service before they reach the condition. → They take the "yes" branch.
3. Repeat step 1 as a student without the consent. → No tag, and the student is not at the service.

## TC-4B-MAIL-05 — Deleting an account, a dead key, disconnecting

1. As a student who is at the service, delete the account. → Within a minute the person is gone from the service.
2. Revoke the key at the service, then change a student's consent. → The settings say that the key is no longer taken. Save a new key. → The change arrives.
3. Press "Rozłącz" and confirm. → "Brak" is chosen, the focus is on the heading, and the people stay at the service.
