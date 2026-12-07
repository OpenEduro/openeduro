import { createHash, randomBytes } from 'node:crypto';
import type { TenantContext } from '@openeduro/platform';
import { Product, ProductFreeClaim } from './entity';
import { ProductError } from './errors';
import { FREE_CLAIMS_PER_EMAIL_HOUR, FREE_CLAIMS_PER_HOUR, FREE_CLAIM_VALID_MS } from './rules';
import { freeOnSale, requireProduct } from './rows';
import { FREE_CLAIM_SCHEMA, type FreeClaimInput } from './schemas';

const HOUR_MS = 60 * 60 * 1000;
/** A link's token is 43 characters (32 random bytes, base64url); anything much longer is not one. */
const TOKEN_MAX_LENGTH = 128;

/** `confirm`: email the link with `token`; `grant`: give the product at once (`grantFreeProduct`). */
export type FreeClaimResult = { status: 'confirm'; token: string } | { status: 'grant' };

export interface ConfirmedClaim {
  productId: string;
  email: string;
  name: string;
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** Claims of one product by one email run one after another, so the hourly limit holds. */
async function lockClaims(
  { em, tenantId }: TenantContext,
  productId: string,
  email: string,
): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `products-claims:${tenantId}:${productId}:${email}`,
  ]);
}

/**
 * A claim of a free product that is for sale (`not-for-sale` otherwise), at most FREE_CLAIMS_PER_HOUR per email
 * and product (`too-many-claims`). With double opt-in it returns the link's token, kept only as a hash and valid
 * for 24 hours; the caller emails it. Without, the caller gives the product at once.
 */
export async function requestFreeClaim(
  context: TenantContext,
  input: FreeClaimInput,
): Promise<FreeClaimResult> {
  const { productId, email, name, now } = FREE_CLAIM_SCHEMA.parse(input);
  const product = await requireProduct(context, productId);
  if (!freeOnSale(product, now)) throw new ProductError('not-for-sale');
  await lockClaims(context, product.id, email);
  const { em, tenantId } = context;
  const recent = await em.count(ProductFreeClaim, {
    product: product.id,
    email,
    createdAt: { $gt: new Date(now.getTime() - HOUR_MS) },
  });
  if (recent >= FREE_CLAIMS_PER_HOUR) throw new ProductError('too-many-claims');
  const recentForEmail = await em.count(ProductFreeClaim, {
    email,
    createdAt: { $gt: new Date(now.getTime() - HOUR_MS) },
  });
  if (recentForEmail >= FREE_CLAIMS_PER_EMAIL_HOUR) throw new ProductError('too-many-claims');
  const token = product.requireConfirmation ? randomBytes(32).toString('base64url') : null;
  em.create(ProductFreeClaim, {
    tenantId,
    product,
    email,
    name,
    tokenHash: token === null ? null : hashOf(token),
    expiresAt: token === null ? null : new Date(now.getTime() + FREE_CLAIM_VALID_MS),
    confirmedAt: token === null ? now : null,
    createdAt: now,
  });
  await em.flush();
  return token === null ? { status: 'grant' } : { status: 'confirm', token };
}

/**
 * The claim of the link's `token`, once, while it is valid and its product is still free and for sale; null for an
 * unknown, expired or used link. The caller then gives the product (`grantFreeProduct`).
 */
export async function confirmFreeClaim(
  context: TenantContext,
  token: string,
  now: Date = new Date(),
): Promise<ConfirmedClaim | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > TOKEN_MAX_LENGTH) {
    return null;
  }
  const { em } = context;
  const claim = await em.findOne(ProductFreeClaim, { tokenHash: hashOf(token) });
  if (!claim || claim.confirmedAt != null || claim.expiresAt == null || claim.expiresAt <= now) {
    return null;
  }
  const product = await em.findOne(Product, { id: claim.product.id });
  if (!product || !freeOnSale(product, now)) return null;
  // Once: of two clicks at the same moment, only one confirms.
  const confirmed = await em.nativeUpdate(
    ProductFreeClaim,
    { id: claim.id, confirmedAt: null },
    { confirmedAt: now },
  );
  if (confirmed === 0) return null;
  return { productId: product.id, email: claim.email, name: claim.name };
}
