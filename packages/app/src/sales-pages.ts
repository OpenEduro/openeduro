import { meetingTypes } from '@openeduro/booking';
import { coursePrice, getCourse, getCourseBySlug } from '@openeduro/courses';
import {
  PageError,
  createPage,
  getPage,
  listItemPages,
  listPublishedPages,
  updatePageSettings,
  type NewPageInput,
  type PageItem,
  type PageSettingsInput,
} from '@openeduro/pages';
import type { TenantContext, UsageGate } from '@openeduro/platform';
import { getProduct, productSale, productSaleBySlug } from '@openeduro/products';
import { itemPagePaths, itemKey } from './item-pages';
import { courseOffer, productOffer, storefrontPaths, type PageOffer } from './storefront';

// Sales pages (ADR 0043): the pages module keeps which course or product a page sells, by id; here the item itself is
// read from its module, each time a page is shown, so the price and the program never wait for a publication.

const CATALOGUE_PATH = '/courses';

/** The title of an item the platform has; `invalid-item` for any other. */
async function itemTitle(context: TenantContext, item: PageItem): Promise<string> {
  const found =
    item.kind === 'course' ? await getCourse(context, item.id) : await getProduct(context, item.id);
  if (!found) throw new PageError('invalid-item');
  return found.title;
}

/** Creates a page; one that sells an item starts with its title. */
export async function createPlatformPage(
  context: TenantContext,
  usage: UsageGate,
  input: Omit<NewPageInput, 'itemTitle'>,
): Promise<string> {
  const title = input.item ? await itemTitle(context, input.item) : undefined;
  return createPage(context, usage, { ...input, ...(title ? { itemTitle: title } : {}) });
}

/** Saves a page's settings, checking that the platform has what it now sells; an unchanged item may be deleted. */
export async function updatePlatformPage(
  context: TenantContext,
  pageId: string,
  input: PageSettingsInput,
): Promise<void> {
  if (input.item) {
    const current = (await getPage(context, pageId))?.item;
    const same = current?.kind === input.item.kind && current.id === input.item.id;
    if (!same) await itemTitle(context, input.item);
  }
  await updatePageSettings(context, pageId, input);
}

/** What a page's item is now, on sale or not; null when the platform has it no more. */
export async function pageOffer(
  context: TenantContext,
  item: PageItem,
  now: Date = new Date(),
): Promise<PageOffer | null> {
  if (item.kind === 'course') {
    const course = await getCourse(context, item.id);
    return course ? courseOffer(context, course) : null;
  }
  const product = await getProduct(context, item.id);
  return product ? productOffer(context, product, now) : null;
}

/** The published sales page of the course or product at its own address, sold now or not; null without one. */
export async function salesPagePath(
  context: TenantContext,
  kind: PageItem['kind'],
  slug: string,
): Promise<string | null> {
  const id =
    kind === 'course'
      ? (await getCourseBySlug(context, slug))?.id
      : (await productSaleBySlug(context, slug))?.productId;
  return id ? ((await itemPagePaths(context)).get(itemKey(kind, id)) ?? null) : null;
}

/**
 * The addresses of the platform's sitemap: its published pages, the catalogue and what it sells, each item at one
 * address. The page of a draft, or of a course that is not public, is kept out of search engines (D6).
 */
export async function sitemapPages(
  context: TenantContext,
): Promise<{ path: string; publishedAt: Date | null; noindex: boolean }[]> {
  const concealed = new Set<string>();
  for (const page of await listItemPages(context)) {
    const open =
      page.kind === 'course'
        ? await coursePrice(context, page.id).then(
            (course) => course?.status === 'published' && course.visibility === 'public',
          )
        : await productSale(context, page.id).then(
            (product) => product !== null && product.status !== 'draft',
          );
    if (!open) concealed.add(page.path);
  }
  const pages = (await listPublishedPages(context)).map((page) => ({
    ...page,
    noindex: page.noindex || concealed.has(page.path),
  }));
  const taken = new Set(pages.map((page) => page.path));
  const items = await storefrontPaths(context);
  const meetings = (await meetingTypes(context, { active: true })).map(
    ({ slug }) => `/booking/${slug}`,
  );
  const store = [
    ...(items.length + meetings.length > 0 ? [CATALOGUE_PATH] : []),
    ...items,
    ...(meetings.length > 0 ? ['/booking', ...meetings] : []),
  ];
  return [
    ...pages,
    ...store
      .filter((path) => !taken.has(path))
      .map((path) => ({ path, publishedAt: null, noindex: false })),
  ];
}
