import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import { Funnel, FunnelAlert, FunnelNotice, FunnelRun, FunnelVersion } from './entity';
import { alertsDue, funnelResumed, noticeEmailDue, runDue } from './events';
import { searchFunnels } from './funnels';
import { Migration20261230224514FunnelsInit } from './migrations/Migration20261230224514FunnelsInit';
import { Migration20261231123913EntriesAndNotices } from './migrations/Migration20261231123913EntriesAndNotices';
import { advanceRun, wakeRuns } from './runs';
import type { FunnelServices } from './services';

/**
 * Nothing else lets a person in or moves them on, so a failing job is tried for most of a day (30 s, doubling).
 */
export const FUNNEL_RETRIES = { retryLimit: 11, retryDelaySeconds: 30 };

/**
 * Funnels (PLAN 4b, ADR 0046): the creator's steps as a graph, its published versions and people's way through them.
 * Parents first: a platform's deletion removes children first.
 */
export function funnelsModule({
  services,
}: {
  services: () => Promise<FunnelServices>;
}): ModuleDefinition {
  return defineModule({
    id: 'funnels',
    version: '1.0.0',
    entities: [Funnel, FunnelVersion, FunnelRun, FunnelNotice, FunnelAlert],
    migrations: [
      { name: 'Migration20261230224514FunnelsInit', class: Migration20261230224514FunnelsInit },
      {
        name: 'Migration20261231123913EntriesAndNotices',
        class: Migration20261231123913EntriesAndNotices,
      },
    ],
    search: searchFunnels,
    emits: [runDue, funnelResumed, noticeEmailDue, alertsDue],
    listens: [
      on(
        runDue,
        'job',
        async (payload, context) => advanceRun(context, await services(), payload),
        FUNNEL_RETRIES,
      ),
      on(
        funnelResumed,
        'job',
        async ({ funnelId }, context) => wakeRuns(context, (await services()).events, funnelId),
        FUNNEL_RETRIES,
      ),
    ],
  });
}
