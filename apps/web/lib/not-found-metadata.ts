import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from './auth';

/**
 * The title of a 404 page, with the name of the platform the address serves. Both the `not-found` file and the page
 * that calls `notFound()` export it: Next.js sends the first one's in the HTML and shows the second one's once the
 * page has loaded.
 */
export async function notFoundMetadata(): Promise<Metadata> {
  const title = (await getTranslations('web.store.notFound'))('title');
  const platform = await getAuth().platformOfHost((await headers()).get('host') ?? '');
  return { title: { absolute: platform ? `${title} · ${platform.name}` : title } };
}
