import { redirect } from 'next/navigation';
import { requirePlatform } from '../../../../../../lib/platform';
import {
  PRODUCT_LIST_DEFAULTS,
  productListHref,
  productListParams,
} from '../../../../../../lib/product-list';

/**
 * The course list moved into the panel "Produkty" (D4): its old address, with a search, opens the courses' tab there.
 * The panel's checks run first, so a visitor without a session still goes to the login page with this address.
 */
export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<never> {
  await requirePlatform();
  const { query } = productListParams(await searchParams);
  redirect(productListHref({ ...PRODUCT_LIST_DEFAULTS, type: 'courses', query }));
}
