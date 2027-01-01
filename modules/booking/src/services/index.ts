import type { SecretBox, TenantContext } from '@openeduro/platform';
import { createGoogleCalendar, type GoogleCalendar } from './google';
import { localOverride } from './http';
import { createZoomClient, type ZoomClient } from './zoom';

/** What meetings need to work with Google and Zoom (ADR 0059). */
export interface CalendarDeps {
  box: SecretBox;
  /** Null on an installation without its own Google app. */
  google: GoogleCalendar | null;
  zoom: ZoomClient;
  /** The panel's address, for the link in an event's description. */
  origin: string;
}

/** Opens a new short transaction each time, so that none is open while a service answers. */
export type TenantTransactions = <T>(work: (context: TenantContext) => Promise<T>) => Promise<T>;

/**
 * The services' clients for the app. `GOOGLE_CALENDAR_API_URL` and `ZOOM_API_URL` replace a service's address for the
 * e2e stubs only: on this machine, or the process refuses to start.
 */
export function calendarClientsFromEnv(
  env: Record<string, string | undefined> = process.env,
): Pick<CalendarDeps, 'google' | 'zoom' | 'origin'> {
  const { GOOGLE_CALENDAR_CLIENT_ID: clientId, GOOGLE_CALENDAR_CLIENT_SECRET: clientSecret } = env;
  const baseUrl = localOverride(env, 'GOOGLE_CALENDAR_API_URL');
  const origin = URL.canParse(env.BETTER_AUTH_URL ?? '')
    ? new URL(env.BETTER_AUTH_URL ?? '').origin
    : '';
  return {
    google:
      clientId && clientSecret ? createGoogleCalendar({ clientId, clientSecret, baseUrl }) : null,
    zoom: createZoomClient({ baseUrl: localOverride(env, 'ZOOM_API_URL') }),
    origin,
  };
}
