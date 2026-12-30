'use server';

import type { SignUpAnswer, SignUpError, SignUpField } from '@openeduro/theme-sdk/builder/sign-up';
import { refresh } from 'next/cache';
import { headers } from 'next/headers';
import { z } from 'zod';
import { clientOf } from '../../../../lib/claim-limit';
import { claimFree } from '../../../../lib/free-claim';
import { currentSite } from '../../../../lib/site';
import { studentPlatform } from '../../../../lib/student-platform';

const PRODUCT = z.uuid();
const VALUES = z.object({
  name: z.string().max(400),
  email: z.string().max(400),
  terms: z.boolean(),
  marketing: z.boolean(),
  legalKey: z.string().max(2000),
});
const UNEXPECTED: SignUpAnswer = { notice: 'unexpected' };

/**
 * The form of a page that gives a free product (ADR 0044): the same claim as the cart's, with its limits, emails and
 * consents, in the page's language. A public endpoint: what the product costs is read again, never taken from here.
 */
export async function signUpAction(productId: unknown, values: unknown): Promise<SignUpAnswer> {
  const product = PRODUCT.safeParse(productId);
  const input = VALUES.safeParse(values);
  if (!product.success || !input.success) return UNEXPECTED;
  const site = await currentSite();
  if (!site) return UNEXPECTED;
  const area = await studentPlatform();
  if (area.closed) return { notice: 'notForSale' };
  const result = await claimFree(area, {
    refs: [{ kind: 'product', id: product.data }],
    values: input.data,
    locale: site.language,
    pageLanguage: site.language,
    client: clientOf((await headers()).get('x-forwarded-for')),
  });
  if (result.ok) return { status: result.status };
  if ('fields' in result) {
    const { name, email, terms } = result.fields;
    const errors: Partial<Record<SignUpField, SignUpError>> = {};
    for (const [field, error] of Object.entries({ name, email, terms })) {
      if (error) errors[field as SignUpField] = error.key as SignUpError;
    }
    return { errors };
  }
  // The page shows the new documents, to accept again.
  if (result.notice === 'legalChanged') refresh();
  return { notice: result.notice };
}
