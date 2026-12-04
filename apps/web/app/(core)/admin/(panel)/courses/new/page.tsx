import { listCourses, type CourseSummary } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';
import { platformHost } from '../platform-host';
import { NewCourseForm } from './new-course-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.courses.new');
  return { title: t('title') };
}

/** Courses read per request: the largest page the courses module lists. */
const SOURCES_PAGE_SIZE = 100;

/** Every course of the platform, the courses that can be copied, read a page at a time. */
async function copySources(context: TenantContext): Promise<CourseSummary[]> {
  const first = await listCourses(context, { page: 1, pageSize: SOURCES_PAGE_SIZE });
  const sources = [...first.courses];
  for (let page = 2; sources.length < first.total; page += 1) {
    const next = await listCourses(context, { page, pageSize: SOURCES_PAGE_SIZE });
    if (next.courses.length === 0) break;
    sources.push(...next.courses);
  }
  return sources;
}

/** Mockup `NewCourse` (PLAN 2.1): a course starts empty or as a copy of another course's program and settings. */
export default async function NewCoursePage() {
  const { tenantId } = await requirePlatform();
  const t = await getTranslations('web.courses');
  const courses = await withTenant(await getOrm(), tenantId, (em) => copySources({ em, tenantId }));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Breadcrumbs
          label={t('breadcrumbs')}
          backLabel={t('backToList')}
          items={[{ label: t('title'), href: '/admin/courses' }]}
        />
        <h1 className="text-2xl font-semibold">{t('new.title')}</h1>
      </div>
      <NewCourseForm
        sources={courses.map((course) => ({ id: course.id, title: course.title }))}
        platformHost={await platformHost(tenantId)}
      />
    </div>
  );
}
