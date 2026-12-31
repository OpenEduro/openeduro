import type { EventBus, SecretBox, TenantContext } from '@openeduro/platform';
import type { MailingClients } from './provider';

/** What the mailing asks of the rest of the platform; composed by the app, so the module depends on no other. */
export interface MailingServices {
  events: EventBus;
  /** The person, and when they gave the marketing consent that holds now; null when they are no student. */
  person(
    context: TenantContext,
    userId: string,
  ): Promise<{ email: string; name: string; agreedAt: Date | null } | null>;
  /** Everyone who may have a marketing consent; each is asked about again before anything is sent. */
  agreedUserIds(context: TenantContext): Promise<string[]>;
  /** The person unsubscribed at the mailing service. */
  withdrawConsent(context: TenantContext, userId: string): Promise<void>;
}

export interface MailingDeps {
  box: SecretBox;
  clients: MailingClients;
}
