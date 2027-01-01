import { meetingTypes } from '@openeduro/booking';
import { listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { fileUrl, getFile } from '@openeduro/files';
import { itemPayments } from '@openeduro/payments';
import type { TenantContext } from '@openeduro/platform';
import {
  LIST_PAGE_SIZE_MAX,
  getProduct,
  listProducts,
  productBuyers,
  type ProductDetail,
} from '@openeduro/products';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../../lib/db';
import { getStorage } from '../../../../../../lib/media';
import { requirePlatform } from '../../../../../../lib/platform';
import type { BundleCandidate, MeetingTypeOption, ProductFileView } from './editor-types';

/** The product of the page, read once per request; another platform's product (or no product) is not found. */
export const loadProduct = cache(async (productId: string) => {
  const { tenantId, profile } = await requirePlatform();
  const product = await withTenant(await getOrm(), tenantId, (em) =>
    getProduct({ em, tenantId }, productId),
  );
  if (!product) notFound();
  return { tenantId, profile, product };
});

/** A file product's files with their sizes and signed, short-lived download links (invariant 11). */
async function fileViews(
  context: TenantContext,
  product: ProductDetail,
): Promise<ProductFileView[]> {
  const views: ProductFileView[] = [];
  // One read after another: they share the transaction's connection.
  for (const file of product.files) {
    const stored = await getFile(context, file.fileId);
    const ready = stored?.status === 'ready';
    views.push({
      id: file.fileId,
      name: file.name,
      size: stored?.size ?? null,
      url: ready ? await fileUrl(context, getStorage(), file.fileId) : null,
    });
  }
  return views;
}

/** Every page of a list, read `LIST_PAGE_SIZE_MAX` at a time. */
async function everyPage<T>(
  read: (page: number) => Promise<{ items: T[]; total: number }>,
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const { items, total } = await read(page);
    all.push(...items);
    if (all.length >= total || items.length === 0) return all;
  }
}

/** What a bundle may hold: the platform's courses and its products that are no bundles, by title. */
async function bundleCandidates(context: TenantContext): Promise<BundleCandidate[]> {
  const courses = await everyPage(async (page) => {
    const found = await listCourses(context, { page, pageSize: LIST_PAGE_SIZE_MAX });
    return { items: found.courses, total: found.total };
  });
  const products = await everyPage(async (page) => {
    const found = await listProducts(context, { page, pageSize: LIST_PAGE_SIZE_MAX });
    return { items: found.products, total: found.total };
  });
  return [
    ...courses.map(({ id, title }) => ({ kind: 'course' as const, refId: id, title })),
    ...products
      .filter(({ kind }) => kind !== 'bundle')
      .map(({ id, title }) => ({ kind: 'product' as const, refId: id, title })),
  ];
}

/** What the editor shows besides the form: a product's files, what a bundle may hold, or the types of meetings. */
export async function loadProductContent(
  tenantId: string,
  product: ProductDetail,
): Promise<{
  files: ProductFileView[];
  candidates: BundleCandidate[];
  meetingTypes: MeetingTypeOption[];
}> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const none = { files: [], candidates: [], meetingTypes: [] };
    if (product.kind === 'file') return { ...none, files: await fileViews(context, product) };
    if (product.kind === 'bundle') {
      return { ...none, candidates: await bundleCandidates(context) };
    }
    const types = await meetingTypes(context);
    return {
      ...none,
      meetingTypes: types.map(({ id, name, minutes }) => ({ id, name, minutes })),
    };
  });
}

/** What the editor's sidebar counts (ADR 0035): paying orders, what they brought per currency, and buyers. */
export interface ProductStats {
  sales: number;
  revenue: { currency: string; amount: number }[];
  buyers: number;
}

export async function loadProductStats(tenantId: string, productId: string): Promise<ProductStats> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const payments = await itemPayments(context, { kind: 'product', refId: productId });
    const revenue = new Map<string, number>();
    for (const payment of payments) {
      revenue.set(payment.currency, (revenue.get(payment.currency) ?? 0) + payment.amount);
    }
    return {
      sales: payments.length,
      revenue: [...revenue].map(([currency, amount]) => ({ currency, amount })),
      buyers: (await productBuyers(context, productId)).length,
    };
  });
}
