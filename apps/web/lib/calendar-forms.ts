// Browser-safe: the settings' dialog imports this file, so it takes only types from the booking module's entry point.
import type { ServiceErrorCode } from '@openeduro/booking';
import { ZOOM_KEY, ZOOM_KEY_MAX } from '@openeduro/booking/rules';
import { errorNamed } from './course-forms';

// "Kalendarz i spotkania" on "Integracje" (mockup SettingsIntegrations, ADR 0059). Messages:
// `web.settings.integrations.calendar`.

/** Where Google sends the creator back; the installation's Google app lists this address. */
export const GOOGLE_CALLBACK_PATH = '/api/calendar/google';

export const ZOOM_FIELDS = ['accountId', 'clientId', 'clientSecret'] as const;
export type ZoomField = (typeof ZOOM_FIELDS)[number];
export type ZoomValues = Record<ZoomField, string>;
export type ZoomErrors = Partial<Record<ZoomField, 'required' | 'format'>>;

/** What keeps the keys from being sent. */
export function zoomErrors(values: ZoomValues): ZoomErrors {
  const errors: ZoomErrors = {};
  for (const field of ZOOM_FIELDS) {
    const text = values[field].trim();
    if (!text) errors[field] = 'required';
    else if (text.length > ZOOM_KEY_MAX || !ZOOM_KEY.test(text)) errors[field] = 'format';
  }
  return errors;
}

export const CALENDAR_NOTICES = [
  'denied',
  'expired',
  'missingScopes',
  'apiDisabled',
  'refused',
  'unreachable',
  'inUse',
  'unexpected',
] as const;
export type CalendarNotice = (typeof CALENDAR_NOTICES)[number];

const NOTICES: Readonly<Record<ServiceErrorCode, CalendarNotice>> = {
  unreachable: 'unreachable',
  'invalid-credentials': 'refused',
  'missing-scopes': 'missingScopes',
  'api-disabled': 'apiDisabled',
  rejected: 'unexpected',
};

/** What connecting or disconnecting a service caught, as the settings say it. */
export function calendarNotice(error: unknown): CalendarNotice {
  if (errorNamed(error, 'BookingError')?.code === 'in-use') return 'inUse';
  const code = errorNamed(error, 'ServiceError')?.code;
  return NOTICES[code as ServiceErrorCode] ?? 'unexpected';
}

/** What Google's way back says in the address: `connected`, or why not. */
export const googleResult = (
  value: string | string[] | undefined,
): 'connected' | CalendarNotice | null =>
  value === 'connected' ? value : (CALENDAR_NOTICES.find((notice) => notice === value) ?? null);
