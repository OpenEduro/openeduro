import { z } from 'zod';

// Browser-safe: the settings' form imports it.

export const MAILING_PROVIDERS = ['mailerlite', 'activecampaign'] as const;
export type MailingProvider = (typeof MAILING_PROVIDERS)[number];

export const API_KEY_MAX_LENGTH = 4_000;
export const TAG_MAX_LENGTH = 100;

/** ActiveCampaign answers its API at `<account>.` this host only; the panel is at `<account>.activehosted.com`. */
export const ACTIVECAMPAIGN_HOST = 'api-us1.com';

/** An ActiveCampaign account: its name, or its API or panel address. Nothing else, so the key goes nowhere else. */
export const ACCOUNT_SCHEMA = z
  .string()
  .max(200)
  .transform((given) =>
    given
      .trim()
      .toLowerCase()
      .replace(/^https:\/\//, '')
      .replace(/\/$/, '')
      .replace(/\.(api-us1|activehosted)\.com$/, ''),
  )
  .pipe(z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/));

/** Whether tags may hold this text: ActiveCampaign takes no commas or line breaks. */
export const TAG_SCHEMA = z
  .string()
  .trim()
  .min(1)
  .max(TAG_MAX_LENGTH)
  .regex(/^[^,\p{Cc}]+$/u);

export interface MailingList {
  id: string;
  name: string;
}
