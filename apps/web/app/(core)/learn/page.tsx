import { STUDENT_ROLE } from '@openeduro/auth';
import { getCourse, type CourseDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { recordActivity, studentCourses } from '@openeduro/enrolments';
import { EmptyState } from '@openeduro/ui';
import { BookOpen } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { firstParam, type SearchParams } from '../(auth)/auth-page';
import { getOrm } from '../../../lib/db';
import {
  studentPlatform,
  studentVisitor,
  type StudentPlatform,
} from '../../../lib/student-platform';
import { SignOutButton } from './account-menu';
import { PlatformClosed, PlatformFrame } from './platform-frame';
import { StudentShell } from './student-shell';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.home');
  // The layout's title template applies to the pages below it, not to this one in its own segment.
  return { title: { absolute: `${t('title')} · ${(await studentPlatform()).platform.name}` } };
}

/** The courses a student sees: published ones whose access has not ended, newest enrolment first. */
async function coursesOf(tenantId: string, userId: string): Promise<CourseDetail[]> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const courses: CourseDetail[] = [];
    for (const enrolment of await studentCourses(context, userId)) {
      if (!enrolment.hasAccess) continue;
      const course = await getCourse(context, enrolment.courseId);
      if (course?.status === 'published') courses.push(course);
    }
    return courses;
  });
}

/**
 * The student was here this month (ADR 0018, 0028): only students count, not the people who run the platform and
 * look at it. A failure is logged and never keeps the student from their courses.
 */
async function recordVisit(tenantId: string, userId: string): Promise<void> {
  try {
    await withTenant(await getOrm(), tenantId, (em) => recordActivity({ em, tenantId }, userId));
  } catch (error) {
    console.error(
      'Recording student activity failed:',
      error instanceof Error ? error.name : 'unknown',
    );
  }
}

/** "Dzień dobry, Tomasz": the first word of the name. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * Mockup `StudentHome`, basic for PLAN 2.3a: the greeting and the student's courses. Without a session on this
 * address it is the login page (a link that failed keeps its error); someone signed in who is none of the platform's
 * people may sign out. The continue banner, the menu of courses, "Do zrobienia" and the cards' links come with 2.3b
 * and later phases.
 */
export default async function StudentHomePage({ searchParams }: { searchParams: SearchParams }) {
  const visit = await studentVisitor();
  const { area } = visit;
  if (visit.status === 'closed') return <PlatformClosed area={area} />;
  if (visit.status === 'signed-out') {
    // A sign-in link that failed and came here (e.g. one sent before links named the login page) keeps its error.
    const error = firstParam((await searchParams).error);
    redirect(error ? `/learn/login?${new URLSearchParams({ error }).toString()}` : '/learn/login');
  }
  const { user } = visit.session;
  if (!visit.role) return <NoAccess area={area} email={user.email} />;
  if (visit.role === STUDENT_ROLE) await recordVisit(area.platform.id, user.id);
  const courses = await coursesOf(area.platform.id, user.id);
  const t = await getTranslations('web.learn.home');
  return (
    <StudentShell area={area} user={{ name: user.name, email: user.email }}>
      <h1 className="text-2xl font-semibold">{t('greeting', { name: firstName(user.name) })}</h1>
      <section aria-labelledby="my-courses" className="flex flex-col gap-4">
        <h2 id="my-courses" className="text-lg font-medium">
          {t('myCourses')}
        </h2>
        {courses.length === 0 ? (
          <EmptyState
            icon={<BookOpen />}
            headingLevel={3}
            title={t('empty')}
            description={t('emptyDescription')}
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((course) => (
              <li key={course.id}>
                <CourseCard course={course} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </StudentShell>
  );
}

/** A course of the student (mockup StudentHome); the card opens the course once its pages exist (PLAN 2.3b). */
async function CourseCard({ course }: { course: CourseDetail }) {
  const t = await getTranslations('web.learn.home');
  const lessons = course.modules.reduce((sum, module) => sum + module.lessons.length, 0);
  return (
    <article className="flex h-full min-h-24 flex-col justify-between gap-2 rounded-xl bg-primary p-4 text-primary-foreground">
      <h3 className="text-xl leading-tight font-medium text-pretty">{course.title}</h3>
      <p className="text-sm">
        {t('courseMeta', {
          modules: t('modules', { count: course.modules.length }),
          lessons: t('lessons', { count: lessons }),
        })}
      </p>
    </article>
  );
}

/** Signed in with an account that has no place on this platform (e.g. another platform's student). */
async function NoAccess({ area, email }: { area: StudentPlatform; email: string }) {
  const t = await getTranslations('web.learn.noAccess');
  return (
    <PlatformFrame area={area}>
      <div className="flex w-full flex-col gap-4 rounded-2xl border border-border bg-surface p-6 sm:p-8">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-text-secondary">
          {t('description', { email, platform: area.platform.name })}
        </p>
        <SignOutButton className="self-start" />
      </div>
    </PlatformFrame>
  );
}
