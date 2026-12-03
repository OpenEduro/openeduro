import { EmptyState } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { requirePlatform } from '../../../../lib/platform';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.search');
  return { title: t('title') };
}

/** Longer text is no search term; it is cut before it reaches the page. */
const MAX_QUERY_LENGTH = 200;

/**
 * Mockup `SearchResults` (PLAN 1.7): the topbar search lands here. Results come from the modules that have
 * searchable data (students, orders, courses, community) once they exist; until then every search is empty.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatform();
  const t = await getTranslations('web.search');
  const raw = (await searchParams).q;
  const query = (typeof raw === 'string' ? raw : '').trim().slice(0, MAX_QUERY_LENGTH);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{query ? t('results', { query }) : t('title')}</h1>
      {query ? (
        <EmptyState title={t('empty')} description={t('emptyDescription')} />
      ) : (
        <EmptyState title={t('noQuery')} description={t('noQueryDescription')} />
      )}
    </div>
  );
}
