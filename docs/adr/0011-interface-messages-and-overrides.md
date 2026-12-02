# 0011 — Interface messages and tenant overrides

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

ADR 0006 sets the two i18n layers. This ADR records how the first layer (interface text) is built: where messages come from, how a language is chosen without URL prefixes, and how tenants change texts or add languages without code changes.

## Decision

**Messages.** next-intl in `apps/web`. A request's messages are assembled by `messagesFor()` (`@openeduro/i18n`):

1. the shipped messages of the default language (`pl`) as the base;
2. the shipped messages of the requested language on top;
3. the signed-in tenant's overrides for that language on top of both.

Shipped messages come from each module's `messages` (namespace = module id) and from the app's own files (`apps/web/messages`, namespace `web`). A missing key falls back to Polish.

**Language.** No URL prefixes for now. The order is:

1. the `NEXT_LOCALE` cookie, if it names an available language;
2. the best match of `Accept-Language`: full tag, then primary language, then a regional variant of it, all case-insensitive (`pt-br` matches a tenant's `pt-BR`);
3. Polish.

Available languages are the shipped ones (`pl`, `en`) plus any language the signed-in tenant has overrides for. `<html lang>` follows the choice. Locale prefixes for public pages (SEO) are decided with content translation (Phases 4 and 7).

**Overrides.**

- The `i18n` module (the first installed module, ADR 0010) stores them in `i18n_message_override`: tenant, locale, namespace, dotted key, value. The table is tenant-scoped with forced RLS and passes `expectTenantIsolation` and `expectRlsCoverage`.
- Limits keep every request cheap: at most 5000 overrides and 20 languages per tenant, nesting depth 6. Import files are validated completely (types, depth, counts) before anything is written, and keys that reach object prototypes (`__proto__`, `constructor`, `prototype`) are ignored when merging.
- The contract functions are `setOverride`, `removeOverride`, `listOverrides`, `listOverrideLocales`, `exportOverrides` and `importOverrides`. Export and import use nested next-intl JSON per locale. Input is validated (locale tag, namespace, key path, value up to 5000 characters).
- A tenant adds a language simply by adding overrides for it.
- The panel to edit overrides comes with the settings screens.

**Sessions start in their tenant.** A new session gets the user's oldest organization as its active organization, so tenant data (including overrides) applies right after sign-in and the starting tenant is stable.

**Overrides are cosmetic.** If the session or the overrides cannot be loaded, the page renders with the shipped texts and the error is logged.

**No hard-coded text.** The ESLint rule `openeduro/no-literal-ui-text` (`packages/config/rules`) reports JSX text, string and template literals rendered in JSX (including both branches of conditional and logical expressions, and fragments), and literal `children`, `alt`, `title`, `placeholder`, `label` and `aria-*` text in `apps/web`, `modules` and `packages/ui` (`.tsx`, not tests). Texts without letters and the product name "OpenEduro" are allowed.

**Composition.** `@openeduro/app` holds the installed module list and the `db:migrate` / `db:seed` CLIs, so modules can depend on `@openeduro/platform` without a cycle.

## Alternatives considered

- **Locale prefixes in every URL now:** not needed for the creator panel, and the public-page SEO question belongs to content translation.
- **Instance-wide overrides only:** a creator could not adjust wording for their students; tenant-wide overrides also cover adding a language.
- **`eslint-plugin-i18next` or `jsx-no-literals`:** another dependency for a rule that fits in one small file and matches our allow list.

## Consequences

- Each request with a signed-in tenant makes two small queries for overrides; add caching when measurements ask for it.
- Override values are ICU messages from the tenant. An invalid one only breaks that tenant's text (next-intl falls back); validating ICU syntax on save belongs to the settings panel.
- `apps/web` connects to the database through `connectApp()` with the installed modules' entities.
