# 0006 — i18n in two layers

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The product ships in Polish and English from the start and must accept new languages without code changes. Two different things need translating: the interface we write, and the content creators write.

## Decision

**Layer 1: interface text** (panel, public pages, system emails).

- **next-intl** (App Router + Server Components). Its `use-intl` core also works in modules and the worker without Next.js (0001).
- Default messages are JSON files in each module's package (later also plugins and themes). Overrides and new languages come from the database and are edited in the panel; both are merged in `getRequestConfig`.
- A new language needs no code change: add it in the panel, translate, export/import files. Missing keys fall back to the default language.
- No hardcoded user-facing strings; a lint rule enforces it.

**Layer 2: creator content** (courses, lessons, builder pages, marketing emails).

- One pattern: every translatable entity has a translations table (`entity id`, `locale`, fields). A builder page is a separate document per language. A new language adds rows, not columns.
- The creator sets a default language and adds others. The translation UI is part of the MVP.

**Formatting:** `Intl` for dates, numbers and currencies. Times are stored in UTC and shown in the user's time zone.

## Alternatives considered

- **Files only:** no way to manage translations from the panel.
- **Database only:** modules could not ship default translations.

## Consequences

- Every module ships PL and EN message files.
- Every translatable entity needs a translations table and an isolation test like any other business table.
