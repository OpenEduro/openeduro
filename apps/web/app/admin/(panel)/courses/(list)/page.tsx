import { listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { usageGate, type TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  COURSE_LIST_PAGE_SIZE,
  listLimit,
  pageCount,
  searchTerm,
} from '../../../../../lib/course-forms';
import { getOrm, registry } from '../../../../../lib/db';
import { requirePlatform } from '../../../../../lib/platform';
import { CourseList } from './course-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.courses');
  return { title: t('title') };
}

function single(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** The requested page of the list; a page past the end (an old link) shows the last one. */
async function coursePage(context: TenantContext, query: string, requested: number) {
  const pageSize = COURSE_LIST_PAGE_SIZE;
  const first = await listCourses(context, { query, page: requested, pageSize });
  const last = pageCount(first.total);
  if (requested <= last) return { ...first, page: requested };
  return { ...(await listCourses(context, { query, page: last, pageSize })), page: last };
}

/**
 * Mockup `CourseList` (PLAN 2.1): the platform's courses with search and pages, read on the server (search ignores
 * case and Polish letters). A hosted edition's limit shows above the list; the open-source app has none.
 */
export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId } = await requirePlatform();
  const params = await searchParams;
  const query = searchTerm(single(params.q));
  const page = Number.parseInt(single(params.page), 10);
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await coursePage(
      context,
      query,
      Number.isSafeInteger(page) && page > 1 ? page : 1,
    );
    // Read-only: it never blocks anything, it only tells the list to show the limit (ADR 0018).
    const limit = listLimit(await usageGate(registry).canCreate(context, 'course'));
    return { ...found, limit };
  });
  return (
    <CourseList
      courses={list.courses}
      total={list.total}
      page={list.page}
      query={query}
      limit={list.limit}
    />
  );
}
