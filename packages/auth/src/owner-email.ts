import type { AuthInstance } from './auth';
import type { EmailMessage, EmailSender } from './email';
import type { Locale } from './emails';
import { PANEL_LOCALES } from './rules';

const OWNER_ROLE = 'owner';

/** An owner of a platform as an email to them needs it. The fields fit `authEmail()`. */
export interface OwnerRecipient {
  to: string;
  name: string;
  /** Their panel language, or the installation's default. */
  locale: Locale;
  /** The platform's name. */
  platform: string;
}

export interface OwnerEmailOptions {
  organizationId: string;
  /**
   * Writes the message for one owner. The recipient is always the owner, whatever it returns. An error it throws stops
   * the sending and is passed on as it is, so it must not contain personal data.
   */
  build: (owner: OwnerRecipient) => Omit<EmailMessage, 'to'>;
}

/** Only the code: SMTP messages often quote the recipient, and a job's error is stored without tenant RLS. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'no code';
}

/**
 * Emails every owner of the organization, each in their panel language. Made for a worker job: every owner is tried,
 * then a failed send throws so the job is retried (owners already told may get it twice, ADR 0017). An organization
 * that no longer exists gets nothing.
 */
export async function sendToOwners(
  {
    context,
    email,
    locale,
  }: { context: AuthInstance['$context']; email: EmailSender; locale: Locale },
  { organizationId, build }: OwnerEmailOptions,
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
    const message = build({
      to: user.email,
      name: user.name,
      locale: PANEL_LOCALES.find((known) => known === stored) ?? locale,
      platform: organization.name,
    });
    try {
      await email.send({ ...message, to: user.email });
    } catch (error) {
      failures.push(errorCode(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Sending ${failures.length} owner email(s) failed (${[...new Set(failures)].join(', ')})`,
    );
  }
}
