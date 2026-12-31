# 0052 — Panel extension points for builds based on this app

- **Status:** Accepted. Replaces the sentence of [ADR 0018](0018-usage-limits-extension-point.md) that how the sidebar's usage slot is filled does not belong to this repository.
- **Date:** 2026-12-31

## Context

The panel's menu has an empty slot for an extra block, but filling it means editing the panel's own files. The list of settings sections is fixed in a component. Emails to every owner of a platform exist only inside the notice about its deletion (ADR 0017).

Whoever builds their own version on this app has to change these files again after every update. ADR 0004 asks for explicit extension points with a working open-source default instead.

## Decision

Three extension points. This repository uses the third one itself and leaves the first two empty, so the panel looks and works as before.

- **One file to replace: `apps/web/lib/panel-extensions.tsx`.** A build based on this app replaces it as a whole. Everything else such a build adds (pages, texts) is new files. The file exports:
  - `SidebarUsage`: a component that gets `{ tenantId }`, or `null`. The panel's layout renders it into the `usage` slot of `SidebarNav`, in a `Suspense` boundary without a placeholder. With `null` the slot gets nothing, so no line is drawn. When the component renders nothing, its frame is hidden.
  - `settingsSections`: entries for the settings menu, each with `href`, `labelKey` and `managersOnly`. They come after the app's own sections, in the given order. `labelKey` is a full message key, translated on the server like the app's own.
- **The types stay outside that file.** `SettingsSection` and the app's own list are in `apps/web/lib/settings-sections.ts`, so replacing the file cannot remove them. `managersOnly` is required: the author decides who sees an entry.
- **The menu is not access control** (ADR 0012). `managersOnly` only hides an entry. Every page calls `requirePlatform()` itself, and a page for owners and admins also checks `canManageOrganization()`.
- **`auth.sendToOwners({ organizationId, build })`** emails every owner of a platform.
  - `build` gets the owner's address, name, language and the platform's name, and returns the subject and the text. The recipient is always the owner, whatever `build` returns.
  - The rules of ADR 0017 apply: every owner is tried, then a failed send throws so the job is retried, and an owner may get the email twice. The error holds the number of failed sends and their codes, never an address or the mail server's answer. An error thrown by `build` itself is a bug in the code: it stops the sending and is passed on as it is, so it must not contain personal data.
  - It is for server code only and has no endpoint. `organizationId` comes from the job's context, never from a request.
  - The deletion notice uses it, so the rule for who is an owner exists once.

## Alternatives considered

- **Fields in `defineModule`:** modules know neither Next.js nor screens (ADR 0010), and a component in the registry would load the UI into the worker.
- **An environment variable with the path of a file:** the bundler needs the import at build time, types would be lost, and a wrong path would show only in a build or at runtime.
- **Each build sends its own emails to owners:** it would repeat who counts as an owner (also with several roles), the choice of language and the handling of failed sends.
- **An error boundary around the block:** a new component that nothing in this repository would use. The rule is written in the file instead.

## Consequences

- A build based on this app keeps one replaced file across updates. If the contract changes, its type check fails.
- An error that escapes the block replaces the whole panel with the error page, so the block handles its own errors.
- The block and the settings menu are rendered by layouts, which do not run again when people move between pages. They can be out of date until a refresh.
- The block is rendered twice, in the sidebar and in the phone's menu, so it cannot use fixed `id`s.
- Automated tests cover the parts: the menu with sample entries, the slot in `SidebarNav`, the emails. A filled panel as a whole is checked by hand.
