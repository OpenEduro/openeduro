import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/**
 * A user was given access to a product (bought, by hand or claimed for free); the app emails the download link unless
 * the creator gave it by hand without one (`notify`, ADR 0035; jobs queued before it default to sending). Ids only,
 * never personal data (ADR 0010).
 */
export const productAccessGranted = defineEvent(
  'products.access-granted',
  z.object({ accessId: z.uuid(), notify: z.boolean().default(true) }),
);
