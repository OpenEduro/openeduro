import { storefrontProduct } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getOrm } from '../../../../../lib/db';
import { notFoundMetadata } from '../../../../../lib/not-found-metadata';
import { currentSite } from '../../../../../lib/site';
import { itemMetadata } from '../../../../../lib/store-seo';
import { studentPlatform } from '../../../../../lib/student-platform';
import { ItemPage } from '../../item-page';

type Params = Promise<{ slug: string }>;

/** The product the platform sells at this address, read once per request. */
const load = cache(async (slug: string) => {
  const site = await currentSite();
  if (!site) return null;
  const item = await withTenant(await getOrm(), site.tenantId, (em) =>
    storefrontProduct({ em, tenantId: site.tenantId }, slug),
  );
  return item ? { site, item } : null;
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await load((await params).slug);
  return found ? itemMetadata(found.site, found.item) : notFoundMetadata();
}

export default async function ProductPage({ params }: { params: Params }) {
  const area = await studentPlatform();
  if (area.closed) return null;
  const found = await load((await params).slug);
  if (!found) notFound();
  return <ItemPage item={found.item} site={found.site} timeZone={area.timeZone} />;
}
