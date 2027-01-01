import {
  currentCertificate,
  getCourseCertificate,
  studentCertificates,
  waitsForName,
} from '@openeduro/certificates';
import type { CourseDetail } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { courseProgress, type CourseProgress } from '@openeduro/enrolments';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { courseCertificatePath, ownCertificatePath } from '../../../../../../lib/certificate-forms';
import { getOrm } from '../../../../../../lib/db';
import { learnerCourse, learnerVisit, type Learner } from '../../../../../../lib/learning';
import {
  LEARN_HOME,
  coursePagePath,
  moduleSummary,
  previewProgress,
  progressByLesson,
} from '../../../../../../lib/learning-view';
import {
  CourseTabs,
  LessonMarkIcon,
  LockCard,
  PageHeading,
  PreviewBanner,
} from '../../../learning-parts';
import { PlatformClosed, PlatformNoAccess } from '../../../platform-frame';
import { StudentShell } from '../../../student-shell';
import { ClaimForm } from './claim-form';

type Params = Promise<{ slug: string }>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('web.learn.certificates'))('one') };
}

type CertificateState =
  | { kind: 'no-access' }
  | { kind: 'none' }
  | { kind: 'issued'; id: string }
  | { kind: 'name'; course: CourseDetail }
  | { kind: 'missing'; course: CourseDetail; progress: CourseProgress };

/** Where the learner is with the course's certificate. */
async function certificateState(learner: Learner, slug: string): Promise<CertificateState> {
  const tenantId = learner.area.platform.id;
  const userId = learner.user.id;
  return withTenant(await getOrm(), tenantId, async (em): Promise<CertificateState> => {
    const context = { em, tenantId };
    const found = await learnerCourse(context, learner, slug);
    if (found.kind === 'no-access') return { kind: 'no-access' };
    const { course } = found;
    const courseId = course.id;
    const own = learner.preview
      ? null
      : currentCertificate(await studentCertificates(context, userId), courseId);
    if (own) return { kind: 'issued', id: own.id };
    if (!(await getCourseCertificate(context, courseId))?.settings.enabled) return { kind: 'none' };
    if (await waitsForName(context, { courseId, userId })) return { kind: 'name', course };
    const progress = learner.preview
      ? previewProgress(course)
      : await courseProgress(context, { userId, courseId, timeZone: learner.area.timeZone });
    return { kind: 'missing', course, progress };
  });
}

/**
 * The tab "Certyfikat" of mockup `StudentCertificate` (ADR 0057): what is missing, the name the certificate waits for
 * (D3), or the certificate itself, which has a page of its own.
 */
export default async function CourseCertificatePage({ params }: { params: Params }) {
  const { slug } = await params;
  const visit = await learnerVisit(courseCertificatePath(slug));
  if (visit.status === 'closed') return <PlatformClosed area={visit.area} />;
  if (visit.status === 'outsider')
    return <PlatformNoAccess area={visit.area} email={visit.email} />;
  const { learner } = visit;
  const state = await certificateState(learner, slug);
  if (state.kind === 'issued') redirect(ownCertificatePath(state.id));
  if (state.kind === 'none') notFound();
  const t = await getTranslations('web.learn');
  if (state.kind === 'no-access') {
    return (
      <StudentShell area={learner.area} user={learner.user}>
        <LockCard
          title={t('course.noAccessTitle')}
          text={t('lesson.locked.noAccessText')}
          href={LEARN_HOME}
          cta={t('lesson.locked.noAccessCta')}
        />
      </StudentShell>
    );
  }
  const { course } = state;
  return (
    <StudentShell area={learner.area} user={learner.user}>
      {learner.preview ? <PreviewBanner /> : null}
      <PageHeading
        backLabel={t('course.back')}
        crumbs={[
          { label: t('course.myCourses'), href: LEARN_HOME },
          { label: course.title, href: coursePagePath(course.slug) },
          { label: t('certificates.one') },
        ]}
        title={course.title}
      />
      <CourseTabs slug={course.slug} tab="certificate" />
      <div className="max-w-3xl">
        {state.kind === 'name' ? (
          <ClaimForm courseId={course.id} email={learner.user.email} />
        ) : (
          <Missing course={course} progress={state.progress} />
        )}
      </div>
    </StudentShell>
  );
}

/** "Do certyfikatu brakuje": each module with how much of it is done, or that the certificate is on its way. */
async function Missing({ course, progress }: { course: CourseDetail; progress: CourseProgress }) {
  const t = await getTranslations('web.learn.certificates');
  if (progress.total > 0 && progress.completedCount === progress.total) {
    return (
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-6">
        <h2 className="text-lg font-semibold">{t('comingTitle')}</h2>
        <p className="text-text-secondary">{t('coming')}</p>
      </section>
    );
  }
  const byLesson = progressByLesson(progress);
  return (
    <section
      aria-labelledby="certificate-missing"
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6"
    >
      <h2 id="certificate-missing" className="text-lg font-semibold">
        {t('missing')}
      </h2>
      <ul className="flex flex-col gap-3">
        {course.modules
          .filter(({ lessons }) => lessons.length > 0)
          .map(({ id, title, lessons }) => {
            const summary = moduleSummary(lessons.map((lesson) => byLesson.get(lesson.id)));
            const done = lessons.filter((lesson) => byLesson.get(lesson.id)?.completed).length;
            return (
              <li key={id} className="flex items-center gap-3">
                <LessonMarkIcon
                  mark={
                    done === lessons.length
                      ? 'completed'
                      : summary.kind === 'opens'
                        ? 'locked'
                        : 'todo'
                  }
                />
                <span className="min-w-0 flex-1 text-pretty">{title}</span>
                <span className="shrink-0 text-sm text-text-secondary">
                  {t('done', { completed: done, total: lessons.length })}
                </span>
              </li>
            );
          })}
      </ul>
    </section>
  );
}
