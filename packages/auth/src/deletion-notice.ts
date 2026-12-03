import type { AuthInstance } from './auth';
import type { EmailSender } from './email';
import { authEmail, type Locale } from './emails';
import { PANEL_LOCALES } from './rules';

/** What happened to the platform's scheduled deletion (ADR 0017). */
export type DeletionNotice =
  | { kind: 'deletionScheduled'; dueAt: Date; timeZone: string | null }
  | { kind: 'deletionCancelled' };

/** Where an owner cancels the deletion and downloads the data (mockup DataPrivacy). */
const DATA_SETTINGS_PATH = '/admin/settings/data';
const OWNER_ROLE = 'owner';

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

/** Only the code: SMTP messages often quote the recipient, and a job's error is stored without tenant RLS. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'no code';
}

/**
 * Emails every owner of the organization that its deletion was scheduled or cancelled, each in their panel
 * language, so a deletion requested from a hijacked session does not go unnoticed (ADR 0017). Runs in a worker job:
 * every owner is tried, then a failed send throws so the job is retried (owners already told may get it twice).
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
  const ctx = await context;
  const organization = await ctx.adapter.findOne<{ name: string }>({
    model: 'organization',
    where: [{ field: 'id', value: organizationId }],
  });
  if (!organization) return;
  const members = await ctx.adapter.findMany<{ userId: string; role: string }>({
    model: 'member',
    where: [
      { field: 'organizationId', value: organizationId },
      { field: 'role', value: OWNER_ROLE, operator: 'contains' },
    ],
  });
  // A member may hold several roles ("owner,admin").
  const owners = members.filter((member) => member.role.split(',').includes(OWNER_ROLE));
  const failures: string[] = [];
  for (const { userId } of owners) {
    const user = await ctx.internalAdapter.findUserById(userId);
    if (!user) continue;
    // `locale` is this app's additional user field (schemaOptions), unknown to the generic adapter type.
    const stored = (user as { locale?: unknown }).locale;
    const ownerLocale = PANEL_LOCALES.find((known) => known === stored) ?? locale;
    const message = authEmail(notice.kind, {
      locale: ownerLocale,
      to: user.email,
      name: user.name,
      platform: organization.name,
      url: new URL(DATA_SETTINGS_PATH, baseURL).toString(),
      ...(notice.kind === 'deletionScheduled'
        ? { date: formatDueAt(notice.dueAt, ownerLocale, notice.timeZone) }
        : {}),
    });
    try {
      await email.send(message);
    } catch (error) {
      failures.push(errorCode(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Sending ${failures.length} deletion notice(s) failed (${[...new Set(failures)].join(', ')})`,
    );
  }
}
