# 0005 — Module and plugin contract: `defineModule`

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The MVP needs integrations (Zapier, n8n, custom scripts) and, later, an ecosystem of extensions. Freezing a public plugin SDK before we know the real needs would slow the MVP and lock in a bad API. At the same time, our own modules should already be built the way future extensions will be.

## Decision

- **MVP:** a public REST API with API keys, plus webhooks. Both versioned from the first release.
- **From the MVP:** every module registers through one pattern, which later becomes the public SDK:

```ts
// modules/courses/module.ts
export default defineModule({
  id: 'courses',
  version: '1.0.0',
  dependsOn: ['payments'],
  permissions: [...],
  events: { emits: [...], listens: [...] },
  routes, adminPages, settings, jobs, migrations,
})
```

- **Later (ecosystem stage):** two kinds of extensions:
  - **apps:** external, using the API, webhooks and extension points in the panel; the only kind allowed in a hosted marketplace, which never runs third-party code;
  - **code plugins:** self-hosted only, installed at build time, AGPL-compatible.

## Alternatives considered

- **A public plugin SDK in the MVP:** delays the MVP and freezes the API before the needs are known.
- **External apps only, never code:** self-hosted installs would lose deep extensibility.

## Consequences

- Each of our modules is a test of the future plugin API.
- Commercial features (0004) use the same contract, which keeps the core free of commercial code.
