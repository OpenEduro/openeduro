import { coursePrice, listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { courseSettingsValues } from '../../../../../../../lib/course-forms';
import { getOrm } from '../../../../../../../lib/db';
import { platformProfile } from '../../../../../../../lib/platform';
import { coursePriceValues } from '../../../../../../../lib/price-forms';
import { loadOffers } from '../../../offers/load';
import { OffersEditor } from '../../../offers/offers-editor';
import { platformHost } from '../../platform-host';
import { loadCourse } from '../course';
import { CourseHeader } from '../course-header';
import { CoursePresentation } from './course-presentation';
import { CourseSettingsForm } from './settings-form';

type Params = Promise<{ courseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('settings')} · ${course.title}` };
}

/** The largest page `listCourses` gives. */
const COURSES_PER_READ = 100;

/** Every course of the platform by title, for the prerequisite select. */
async function allCourses(context: TenantContext): Promise<{ id: string; title: string }[]> {
  const courses: { id: string; title: string }[] = [];
  for (let page = 1; ; page += 1) {
    const found = await listCourses(context, { page, pageSize: COURSES_PER_READ });
    courses.push(...found.courses.map(({ id, title }) => ({ id, title })));
    if (courses.length >= found.total || found.courses.length === 0) return courses;
  }
}

/**
 * Mockup `CourseSettings`, tab "Ustawienia": the address and the visibility (PLAN 2.1), the price (PLAN 3) and the
 * access (PLAN 2.3a), and the
 * offers its cart makes ("Oferty w koszyku", ADR 0034). The certificate, the community and languages come with their modules.
 */
export default async function CourseSettingsPage({ params }: { params: Params }) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  const { courses, sale } = await withTenant(await getOrm(), tenantId, async (em) => ({
    courses: await allCourses({ em, tenantId }),
    sale: await coursePrice({ em, tenantId }, course.id),
  }));
  const { currency } = await platformProfile(tenantId);
  const offers = await loadOffers(tenantId, { kind: 'course', id: course.id });
  return (
    <div className="flex flex-col gap-6">
      <CourseHeader course={course} tab="settings" />
      <CourseSettingsForm
        courseId={course.id}
        initial={{
          ...courseSettingsValues(course),
          ...coursePriceValues(sale?.price ?? null, currency ?? undefined),
        }}
        otherCourses={courses.filter((other) => other.id !== course.id)}
        platformHost={await platformHost(tenantId)}
      />
      <CoursePresentation
        courseId={course.id}
        mediaBase={`/media/${tenantId}`}
        coverFileId={course.coverFileId}
        longDescription={course.longDescription ?? ''}
      />
      <OffersEditor data={offers} />
    </div>
  );
}
