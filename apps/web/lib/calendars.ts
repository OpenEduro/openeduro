import {
  calendarClientsFromEnv,
  refreshBusyTimes,
  type CalendarDeps,
  type TenantTransactions,
} from '@openeduro/booking';
import { withTenant } from '@openeduro/db';
import { secretBoxFromEnv } from '@openeduro/platform';
import { getOrm } from './db';

// One per copy of the modules (route handlers are bundled with their own), so an error of a client is always of the
// class the module knows.
let deps: CalendarDeps | undefined;

/** ENCRYPTION_KEY's box and the clients of Google and Zoom (ADR 0059), created on first use. */
export function getCalendarDeps(): CalendarDeps {
  deps ??= { box: secretBoxFromEnv(), ...calendarClientsFromEnv() };
  return deps;
}

/** The platform's transactions, a new one each call: none is open while a service answers. */
export async function tenantTransactions(tenantId: string): Promise<TenantTransactions> {
  const orm = await getOrm();
  return (work) => withTenant(orm, tenantId, (em) => work({ em, tenantId }));
}

/** Reads the creator's Google calendar before free times are shown, or taken (`fresh`). Never fails (ADR 0059). */
export async function readCalendar(tenantId: string, { fresh = false } = {}): Promise<void> {
  await refreshBusyTimes(await tenantTransactions(tenantId), getCalendarDeps(), { fresh });
}
