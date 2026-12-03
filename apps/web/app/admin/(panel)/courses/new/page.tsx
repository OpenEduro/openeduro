import { listCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { Breadcrumbs } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getOrm } from '../../../../../lib/db';
import { requirePlatform } from '../../../../../lib/platform';
import { platformHost } from '../platform-host';
import { NewCourseForm } from './new-course-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.courses.new');
  return { title: t('title') };
}

/** Most courses offered for copying; a platform with more searches the list instead. */
const COPY_SOURCES_MAX = 500;

/** Mockup `NewCourse` (PLAN 2.1): a course starts empty or as a copy of another course's program and settings. */
export default async function NewCoursePage() {
  const { tenantId } = await requirePlatform();
  const t = await getTranslations('web.courses');
  const { courses } = await withTenant(await getOrm(), tenantId, (em) =>
    listCourses({ em, tenantId }, { page: 1, pageSize: COPY_SOURCES_MAX }),
  );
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
