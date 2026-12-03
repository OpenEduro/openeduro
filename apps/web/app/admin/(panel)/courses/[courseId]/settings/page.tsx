import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { platformHost } from '../../platform-host';
import { loadCourse } from '../course';
import { CourseHeader } from '../course-header';
import { CourseSettingsForm } from './settings-form';

type Params = Promise<{ courseId: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { course } = await loadCourse((await params).courseId);
  const t = await getTranslations('web.courses.header');
  return { title: `${t('settings')} · ${course.title}` };
}

/**
 * Mockup `CourseSettings`, tab "Ustawienia" (PLAN 2.1): the address and the visibility. Price, access, the
 * certificate, the community and languages come with their modules.
 */
export default async function CourseSettingsPage({ params }: { params: Params }) {
  const { tenantId, course } = await loadCourse((await params).courseId);
  return (
    <div className="flex flex-col gap-6">
      <CourseHeader course={course} tab="settings" />
      <CourseSettingsForm
        courseId={course.id}
        initial={{ slug: course.slug, visibility: course.visibility }}
        platformHost={await platformHost(tenantId)}
      />
    </div>
  );
}
