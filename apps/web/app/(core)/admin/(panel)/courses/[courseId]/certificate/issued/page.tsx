import { getCourseCertificate, listCertificates } from '@openeduro/certificates';
import { certificateStatus, verifyPath } from '@openeduro/certificates/rules';
import { withTenant } from '@openeduro/db';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { getAuth } from '../../../../../../../../lib/auth';
import { calendarDay } from '../../../../../../../../lib/calendar';
import { ISSUED_PAGE_SIZE } from '../../../../../../../../lib/certificate-forms';
import { pageCount, searchTerm } from '../../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../../lib/db';
import { platformProfile, platformTimeZone } from '../../../../../../../../lib/platform';
import { loadCourse } from '../../course';
import { IssuedCertificates } from './issued-certificates';

type Params = Promise<{ courseId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.certificates.issued');
  return { title: `${t('title')} · ${course.title}` };
}

const single = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value : '';

/** Mockup `CertificatesIssued` (ADR 0057): a course's certificates with search and pages, read on the server. */
export default async function IssuedCertificatesPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const search = await searchParams;
  const query = searchTerm(single(search.q));
  const requested = Number.parseInt(single(search.page), 10);
  const list = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const read = (page: number, term = query, pageSize = ISSUED_PAGE_SIZE) =>
      listCertificates(context, { courseId: course.id, query: term, page, pageSize });
    const first = Number.isSafeInteger(requested) && requested > 1 ? requested : 1;
    let found = await read(first);
    // A page past the end (an old link) shows the last one.
    const page = Math.min(first, pageCount(found.total, ISSUED_PAGE_SIZE));
    if (page !== first) found = await read(page);
    return {
      ...found,
      page,
      all: query ? (await read(1, '', 1)).total : found.total,
      enabled: (await getCourseCertificate(context, course.id))?.settings.enabled ?? false,
    };
  });
  const auth = getAuth();
  const platform = await auth.platformById(tenantId);
  const today = calendarDay(new Date(), platformTimeZone(await platformProfile(tenantId)));
  return (
    <IssuedCertificates
      courseId={course.id}
      courseTitle={course.title}
      rows={list.certificates.map((each) => ({
        id: each.id,
        number: each.number,
        name: each.name,
        issuedOn: each.issuedOn,
        expiresOn: each.expiresOn,
        status: certificateStatus(each, today),
        href: `${platform ? auth.studentAreaOrigin(platform) : ''}${verifyPath(each.code)}`,
      }))}
      total={list.total}
      all={list.all}
      page={list.page}
      query={query}
      enabled={list.enabled}
      canManage={await auth.canManageOrganization(await headers())}
    />
  );
}
