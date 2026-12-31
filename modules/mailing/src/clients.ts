import { createActiveCampaignClient } from './activecampaign';
import { localOverride } from './http';
import { createMailerLiteClient } from './mailerlite';
import type { MailingClients } from './provider';

/**
 * The mailing services' clients for the app. `MAILERLITE_API_URL` and `ACTIVECAMPAIGN_API_URL` replace a service's
 * address for the e2e stubs only: on this machine, or the process refuses to start (ADR 0049).
 */
export function mailingClientsFromEnv(
  env: Record<string, string | undefined> = process.env,
): MailingClients {
  const options = (name: string) => {
    const baseUrl = localOverride(env, name);
    // A stub has no limits to keep to.
    return baseUrl ? { baseUrl, spacingMs: 0 } : {};
  };
  return {
    mailerlite: createMailerLiteClient(options('MAILERLITE_API_URL')),
    activecampaign: createActiveCampaignClient(options('ACTIVECAMPAIGN_API_URL')),
  };
}
