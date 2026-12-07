import { z } from 'zod';

/**
 * - `not-found`: no such product (or file of it) on this platform (RLS hides other platforms' rows);
 * - `slug-taken`: another product of the platform has the address;
 * - `not-ready`: an active product needs a price and its content (a ready file, or 2 bundle items);
 * - `not-for-sale`: the product is not active within its sale window, or not free where a free one is needed;
 * - `wrong-kind`: files belong to file products, items to bundles;
 * - `invalid-file`: no such ready file uploaded for products on this platform;
 * - `invalid-item`: a bundle holds courses and file products of the platform, never a bundle or itself;
 * - `too-many-files`: the product already has the most files;
 * - `has-access`: the user already has access to the product;
 * - `too-many-claims`: the email claimed the product too often within the hour.
 */
export type ProductErrorCode =
  | 'not-found'
  | 'slug-taken'
  | 'not-ready'
  | 'not-for-sale'
  | 'wrong-kind'
  | 'invalid-file'
  | 'invalid-item'
  | 'too-many-files'
  | 'has-access'
  | 'too-many-claims';

/** An expected refusal; screens show their own translated text for `code`. */
export class ProductError extends Error {
  readonly code: ProductErrorCode;

  constructor(code: ProductErrorCode) {
    super(`Product error: ${code}`);
    this.name = 'ProductError';
    this.code = code;
  }
}

const UUID = z.uuid();

export const isId = (id: string): boolean => UUID.safeParse(id).success;

/** An id from a URL or a form: anything but a UUID cannot name a row, so it is simply not found. */
export function assertId(id: string): void {
  if (!isId(id)) throw new ProductError('not-found');
}
