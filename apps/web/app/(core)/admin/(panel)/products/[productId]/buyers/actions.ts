'use server';

import { endStudentAccess, grantProductByHand } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { resendProductAccess } from '@openeduro/products';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuth } from '../../../../../../../lib/auth';
import { getBus } from '../../../../../../../lib/bus';
import { takeClaim } from '../../../../../../../lib/claim-limit';
import { getOrm } from '../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../lib/platform';
import {
  buyerFailure,
  grantErrors,
  type BuyerNotice,
  type GrantError,
} from '../../../../../../../lib/product-buyers';
import { PRODUCTS_PATH } from '../../../../../../../lib/product-list';

// The server actions of mockup ProductBuyers (ADR 0035): they check who asks and the shape of the input and call the
// products module or the composition in `@openeduro/app`. No business rules live here.

export type BuyerActionResult =
  { ok: true } | { ok: false; field?: GrantError; notice?: BuyerNotice };

const UNEXPECTED: BuyerActionResult = { ok: false, notice: 'unexpected' };
const ID = z.uuid();
const GRANT = z.object({ email: z.string().max(320), notify: z.boolean() });
/** Emails sent again for one buyer per hour: enough to help, too few to spam them. */
const RESENDS_PER_HOUR = 3;
/**
 * Grants by hand per platform per hour: each may make an account and send an email, so a taken-over admin account
 * cannot mass-mail. Like every `takeClaim` limit it is counted per web process.
 */
const GRANTS_PER_HOUR = 50;

function failed(error: unknown, action: string): BuyerActionResult {
  const notice = buyerFailure(error);
  if (notice === 'unexpected') {
    console.error(`${action} failed:`, error instanceof Error ? error.name : 'unknown');
  }
  return { ok: false, notice };
}

const refresh = (productId: string) => revalidatePath(`${PRODUCTS_PATH}/${productId}`, 'layout');

/** "Przyznaj dostęp": the email's person gets the product by hand, without an order or invoice. */
export async function grantAccessAction(
  productId: unknown,
  values: unknown,
): Promise<BuyerActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(productId);
  const input = GRANT.safeParse(values);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const field = grantErrors(input.data).email;
  if (field) return { ok: false, field };
  if (!takeClaim(`grant:${tenantId}`, Date.now(), GRANTS_PER_HOUR)) {
    return { ok: false, notice: 'tooManyGrants' };
  }
  try {
    await grantProductByHand(
      { auth: getAuth(), orm: await getOrm(), events: await getBus() },
      tenantId,
      {
        productId: id.data,
        email: input.data.email.trim(),
        notify: input.data.notify,
      },
    );
  } catch (error) {
    return failed(error, 'Granting a product');
  }
  refresh(id.data);
  return { ok: true };
}

/** "Odbierz dostęp" after its confirmation: access given by hand or for free ends now, unless an order pays for it. */
export async function revokeAccessAction(
  productId: unknown,
  userId: unknown,
): Promise<BuyerActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(productId);
  const user = ID.safeParse(userId);
  if (!tenantId || !id.success || !user.success) return UNEXPECTED;
  try {
    const events = await getBus();
    await withTenant(await getOrm(), tenantId, (em) =>
      endStudentAccess({ em, tenantId }, events, {
        userId: user.data,
        target: { kind: 'product', refId: id.data },
      }),
    );
  } catch (error) {
    return failed(error, 'Revoking a product');
  }
  refresh(id.data);
  return { ok: true };
}

/** "Wyślij link ponownie": the access email again, a few times an hour per buyer at most. */
export async function resendAccessAction(
  productId: unknown,
  userId: unknown,
): Promise<BuyerActionResult> {
  const tenantId = await managedPlatform();
  const id = ID.safeParse(productId);
  const user = ID.safeParse(userId);
  if (!tenantId || !id.success || !user.success) return UNEXPECTED;
  if (!takeClaim(`resend:${tenantId}:${id.data}:${user.data}`, Date.now(), RESENDS_PER_HOUR)) {
    return { ok: false, notice: 'tooMany' };
  }
  try {
    const events = await getBus();
    await withTenant(await getOrm(), tenantId, (em) =>
      resendProductAccess({ em, tenantId }, events, { productId: id.data, userId: user.data }),
    );
  } catch (error) {
    return failed(error, 'Resending a product');
  }
  return { ok: true };
}
