import { studentList } from '@openeduro/app';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { accessOptions } from '../../../../../lib/access-options';
import { getAuth } from '../../../../../lib/auth';
import { getOrm } from '../../../../../lib/db';
import { PEOPLE_PAGE_SIZE, peopleListParams } from '../../../../../lib/people';
import { platformTimeZone, requirePlatform } from '../../../../../lib/platform';
import { StudentList } from './student-list';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.people');
  return { title: t('title') };
}

/**
 * Mockup Students (PLAN 3, ADR 0038), "Ludzie › Kursanci": the platform's students with the activity tabs, search and
 * pages in the address, read on the server. Names, emails and money: for owners and admins only, like the orders.
 */
export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId, profile } = await requirePlatform();
  const auth = getAuth();
  if (!(await auth.canManageOrganization(await headers()))) notFound();
  const state = peopleListParams(await searchParams);
  const now = new Date();
  const list = await studentList(
    { auth, orm: await getOrm() },
    tenantId,
    { ...state, pageSize: PEOPLE_PAGE_SIZE },
    now,
  );
  return (
    <StudentList
      rows={list.rows.map((row) => ({
        ...row,
        joinedAt: row.joinedAt.toISOString(),
        lastSeen: row.lastSeen?.toISOString() ?? null,
      }))}
      total={list.total}
      counts={list.counts}
      state={{ ...state, page: list.page }}
      options={await accessOptions(tenantId)}
      now={now.toISOString()}
      timeZone={platformTimeZone(profile)}
    />
  );
}
