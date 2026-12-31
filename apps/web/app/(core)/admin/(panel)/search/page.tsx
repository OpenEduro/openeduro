import { findStudents } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { searchModules } from '@openeduro/platform';
import { EmptyState, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../lib/auth';
import { searchTerm } from '../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../lib/db';
import { PEOPLE_PATH } from '../../../../../lib/people';
import { requirePlatform } from '../../../../../lib/platform';
import { searchHitHref } from '../../../../../lib/search-links';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.search');
  return { title: t('title') };
}

/** Most hits shown per module. */
const HITS_PER_MODULE = 20;

/** Modules whose results the panel can name and open (ADR 0023); orders and posts join with theirs. */
const MODULE_TITLES = new Set(['courses', 'pages', 'funnels']);

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * Mockup `SearchResults` (PLAN 1.7): the topbar search lands here. Every installed module that can search answers
 * in the tenant's transaction (ADR 0023); the results are grouped by module and link to their screens. Students come
 * from the accounts, for owners and admins only (ADR 0038).
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId } = await requirePlatform();
  const t = await getTranslations('web.search');
  const raw = (await searchParams).q;
  // Trimmed, cut to its start and without NUL characters, which PostgreSQL text cannot hold.
  const query = searchTerm(typeof raw === 'string' ? raw : '');
  const results = query
    ? await withTenant(await getOrm(), tenantId, (em) =>
        searchModules(registry, { em, tenantId }, query, { limit: HITS_PER_MODULE }),
      )
    : [];
  const auth = getAuth();
  const students =
    query && (await auth.canManageOrganization(await headers()))
      ? await findStudents({ auth, orm: await getOrm() }, tenantId, query, HITS_PER_MODULE)
      : [];
  const moduleGroups = results
    .filter((result) => MODULE_TITLES.has(result.moduleId))
    .map((result) => ({
      moduleId: result.moduleId,
      hits: result.hits.flatMap((hit) => {
        const href = searchHitHref(result.moduleId, hit);
        return href ? [{ ...hit, href }] : [];
      }),
    }))
    .filter((group) => group.hits.length > 0);
  const groups = [
    ...moduleGroups,
    ...(students.length > 0
      ? [
          {
            moduleId: 'people',
            hits: students.map(({ userId, name, email }) => ({
              kind: 'student',
              id: userId,
              title: `${name} · ${email}`,
              href: `${PEOPLE_PATH}/${userId}`,
            })),
          },
        ]
      : []),
  ];
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">{query ? t('results', { query }) : t('title')}</h1>
      {!query ? (
        <EmptyState title={t('noQuery')} description={t('noQueryDescription')} />
      ) : groups.length === 0 ? (
        <EmptyState title={t('empty')} description={t('emptyDescription')} />
      ) : (
        groups.map((group) => (
          <section
            key={group.moduleId}
            aria-labelledby={`search-${group.moduleId}`}
            className="flex flex-col gap-2"
          >
            <h2 id={`search-${group.moduleId}`} className="text-lg font-semibold">
              {t(`modules.${group.moduleId}`)}
            </h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
              {group.hits.map((hit) => (
                <li key={`${hit.kind}:${hit.id}`}>
                  <Link
                    href={hit.href}
                    className={`block px-4 py-3 font-medium hover:bg-surface-muted ${focusRing}`}
                  >
                    {hit.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
