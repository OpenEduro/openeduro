import type { AuthInstance } from './auth';
import type { EmailSender } from './email';
import { authEmail, type Locale } from './emails';
import { sendToOwners } from './owner-email';

/** What happened to the platform's scheduled deletion (ADR 0017). */
export type DeletionNotice =
  | { kind: 'deletionScheduled'; dueAt: Date; timeZone: string | null }
  | { kind: 'deletionCancelled' };

/** Where an owner cancels the deletion and downloads the data (mockup DataPrivacy). */
const DATA_SETTINGS_PATH = '/admin/settings/data';

/** The due time as people read it: the platform's time zone, named, in the owner's language. */
function formatDueAt(dueAt: Date, locale: Locale, timeZone: string | null): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: zone,
      timeZoneName: 'short',
    }).format(dueAt);
  try {
    return format(timeZone ?? 'UTC');
  } catch {
    // A zone the runtime no longer knows: UTC, named in the text, rather than a job that fails on every retry.
    return format('UTC');
  }
}

/**
 * Emails every owner of the organization that its deletion was scheduled or cancelled, each in their panel
 * language, so a deletion requested from a hijacked session does not go unnoticed (ADR 0017). Runs in a worker job
 * and throws when a send fails, see `sendToOwners()`.
 */
export async function sendDeletionNotice(
  {
    context,
    email,
    baseURL,
    locale,
  }: { context: AuthInstance['$context']; email: EmailSender; baseURL: string; locale: Locale },
  organizationId: string,
  notice: DeletionNotice,
): Promise<void> {
  const url = new URL(DATA_SETTINGS_PATH, baseURL).toString();
  await sendToOwners(
    { context, email, locale },
    {
      organizationId,
      build: (owner) =>
        authEmail(notice.kind, {
          ...owner,
          url,
          ...(notice.kind === 'deletionScheduled'
            ? { date: formatDueAt(notice.dueAt, owner.locale, notice.timeZone) }
            : {}),
        }),
    },
  );
}
