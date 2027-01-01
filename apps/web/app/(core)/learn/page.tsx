import { noticesFor, type StudentNotice } from '@openeduro/app';
import { STUDENT_ROLE } from '@openeduro/auth';
import {
  currentCertificate,
  studentCertificates,
  type CertificateDetail,
} from '@openeduro/certificates';
import { getCourse, type CourseDetail, type LessonKind } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  courseProgress,
  getEnrolment,
  recordActivity,
  studentCourses,
  type CourseProgress,
} from '@openeduro/enrolments';
import type { TenantContext } from '@openeduro/platform';
import { Button, cn, EmptyState, Link, Progress } from '@openeduro/ui';
import { BookOpen, FileText, Headphones, ListChecks, NotebookPen, Play } from 'lucide-react';
import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { firstParam, type SearchParams } from '../(auth)/auth-page';
import { ownCertificatePath } from '../../../lib/certificate-forms';
import { getOrm } from '../../../lib/db';
import { videoDurations } from '../../../lib/learning';
import {
  HOME_TITLE_ID,
  calendarDate,
  coursePagePath,
  lessonPagePath,
  lessonPlace,
} from '../../../lib/learning-view';
import { formatDuration } from '../../../lib/media-forms';
import { STORE_PATH } from '../../../lib/store-seo';
import { studentPlatform, studentVisitor } from '../../../lib/student-platform';
import { MyCertificates } from './my-certificates';
import { MyCoupons } from './my-coupons';
import { MyMeetings } from './my-meetings';
import { MyNotices } from './my-notices';
import { MyProducts } from './my-products';
import { PlatformClosed, PlatformNoAccess } from './platform-frame';
import { StudentShell } from './student-shell';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.learn.home');
  // The layout's title template applies to the pages below it, not to this one in its own segment.
  return { title: { absolute: `${t('title')} · ${(await studentPlatform()).platform.name}` } };
}

/** One of the student's courses with where they are in it (mockup StudentHome, "Moje kursy"). */
interface HomeCourse {
  course: CourseDetail;
  progress: CourseProgress;
  completedAt: Date | null;
  /** When the access ends, e.g. of a course on trial (ADR 0053); null for good. */
  accessUntil: Date | null;
  startedAt: Date | null;
  lastActivityAt: Date | null;
  /** The course this one needs first, while it is not completed. */
  prerequisiteTitle: string | null;
}

interface StudentHome {
  courses: HomeCourse[];
  resume: ResumeLesson | null;
  notices: StudentNotice[];
  certificates: CertificateDetail[];
}

/** "Kontynuuj": the lesson of the course the student worked on last. */
interface ResumeLesson {
  course: CourseDetail;
  lessonId: string;
  title: string;
  kind: LessonKind;
  moduleNumber: number;
  watchedPercent: number | null;
  positionSeconds: number;
  durationSeconds: number | null;
}

async function homeCourse(
  context: TenantContext,
  userId: string,
  timeZone: string,
  enrolment: Awaited<ReturnType<typeof studentCourses>>[number],
): Promise<HomeCourse | null> {
  if (!enrolment.hasAccess) return null;
  const course = await getCourse(context, enrolment.courseId);
  if (course?.status !== 'published') return null;
  const progress = await courseProgress(context, { userId, courseId: course.id, timeZone });
  const details = await getEnrolment(context, enrolment.enrolmentId);
  const refused = progress.lessons[0]?.availability;
  const prerequisite =
    refused?.state === 'prerequisite' ? await getCourse(context, refused.courseId) : null;
  return {
    course,
    progress,
    completedAt: enrolment.completedAt,
    accessUntil: details?.accessUntil ?? null,
    startedAt: details?.startedAt ?? null,
    lastActivityAt: details?.lastActivityAt ?? null,
    prerequisiteTitle: prerequisite?.title ?? null,
  };
}

/** The lesson to continue: in the course with the latest activity, where its progress says to resume. */
async function resumeLesson(
  context: TenantContext,
  userId: string,
  timeZone: string,
  courses: readonly HomeCourse[],
): Promise<ResumeLesson | null> {
  const [latest] = courses
    .filter((each) => each.lastActivityAt && each.progress.resumeLessonId)
    .sort((a, b) => (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0));
  const lessonId = latest?.progress.resumeLessonId;
  const place = latest && lessonId ? lessonPlace(latest.course, lessonId) : null;
  if (!latest || !place) return null;
  // The watched share needs the video's length, which only the video module knows.
  const durations = await videoDurations(context, [place.lesson]);
  const videoId = place.lesson.videoId;
  const durationSeconds = videoId ? (durations[videoId] ?? null) : null;
  const progress = durationSeconds
    ? await courseProgress(context, { userId, courseId: latest.course.id, timeZone, durations })
    : latest.progress;
  const lesson = progress.lessons.find((each) => each.lessonId === lessonId);
  return {
    course: latest.course,
    lessonId: place.lesson.id,
    title: place.lesson.title,
    kind: place.lesson.kind,
    moduleNumber: place.moduleNumber,
    watchedPercent: lesson?.watchedPercent ?? null,
    positionSeconds: lesson?.positionSeconds ?? 0,
    durationSeconds,
  };
}

/**
 * The courses a student sees (published, with access that has not ended; newest enrolment first), "Kontynuuj", what
 * the creator's funnels tell them, and their certificates.
 */
async function homeOf(
  tenantId: string,
  { id: userId, name }: { id: string; name: string },
  timeZone: string,
): Promise<StudentHome> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const courses: HomeCourse[] = [];
    // One after another: the queries share the transaction's connection.
    for (const enrolment of await studentCourses(context, userId)) {
      const course = await homeCourse(context, userId, timeZone, enrolment);
      if (course) courses.push(course);
    }
    return {
      courses,
      resume: await resumeLesson(context, userId, timeZone, courses),
      notices: await noticesFor(context, { userId, name }),
      certificates: await studentCertificates(context, userId),
    };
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
 * Mockups `StudentHome` and `StudentHomeMobile` (PLAN 2.3a, 2.3b): the greeting, "Kontynuuj" with the lesson the
 * student worked on last, and their courses with their progress. Without a session on this address it is the login
 * page (a link that failed keeps its error); someone signed in who is none of the platform's people may sign out.
 * The search, the notifications and "Do zrobienia" come with later phases.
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
  if (!visit.role) return <PlatformNoAccess area={area} email={user.email} />;
  if (visit.role === STUDENT_ROLE) await recordVisit(area.platform.id, user.id);
  const { courses, resume, notices, certificates } = await homeOf(
    area.platform.id,
    user,
    area.timeZone,
  );
  // A course's card leads to its certificate; the others, e.g. of a course no longer open to them, get a list.
  const valid = certificates.filter(({ revokedAt }) => revokedAt === null);
  const shown = new Set(courses.map(({ course }) => currentCertificate(valid, course.id)?.id));
  const t = await getTranslations('web.learn.home');
  return (
    <StudentShell area={area} user={{ name: user.name, email: user.email }} section="courses">
      <h1 id={HOME_TITLE_ID} tabIndex={-1} className="text-2xl font-semibold">
        {t('greeting', { name: firstName(user.name) })}
      </h1>
      {notices.length > 0 ? <MyNotices notices={notices} /> : null}
      {resume ? <ResumeCard resume={resume} /> : null}
      <MyMeetings tenantId={area.platform.id} userId={user.id} />
      <MyCoupons tenantId={area.platform.id} userId={user.id} timeZone={area.timeZone} />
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
            action={
              <Button asChild variant="outline">
                <Link href={STORE_PATH}>{t('seeStore')}</Link>
              </Button>
            }
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((item) => (
              <li key={item.course.id}>
                <CourseCard
                  item={item}
                  timeZone={area.timeZone}
                  certificate={currentCertificate(valid, item.course.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <MyCertificates certificates={certificates.filter(({ id }) => !shown.has(id))} />
      <MyProducts tenantId={area.platform.id} userId={user.id} />
    </StudentShell>
  );
}

/** A whole card is one link: the title's, stretched over the card, so the link's name is the title alone. */
const stretchedLink =
  'after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:outline-none';
const cardFocus =
  'relative has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-ring';

const KIND_ICONS = {
  video: Play,
  text: FileText,
  audio: Headphones,
  quiz: ListChecks,
  NotebookPen,
  assignment: NotebookPen,
} as const;

/** "Kontynuuj · kurs · Moduł N", the lesson and, for a video, how much of it was watched (mockup StudentHome). */
async function ResumeCard({ resume }: { resume: ResumeLesson }) {
  const t = await getTranslations('web.learn.home');
  const Icon = KIND_ICONS[resume.kind];
  const watched = resume.kind === 'video' ? resume.watchedPercent : null;
  return (
    <section aria-labelledby="continue-learning">
      <h2 id="continue-learning" className="sr-only">
        {t('continueSection')}
      </h2>
      <article
        className={cn(
          'flex flex-wrap items-center gap-5 rounded-xl border border-border p-4 hover:bg-surface-muted',
          cardFocus,
        )}
      >
        <div
          aria-hidden="true"
          className="flex h-28 w-50 max-w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm text-primary-foreground"
        >
          <Icon className="size-5" />
          {resume.durationSeconds
            ? t('position', {
                position: formatDuration(resume.positionSeconds),
                duration: formatDuration(resume.durationSeconds),
              })
            : null}
        </div>
        <div className="flex min-w-55 flex-1 flex-col gap-1.5">
          <span className="text-sm text-text-secondary">
            {t('continue', { course: resume.course.title, module: resume.moduleNumber })}
          </span>
          <h3 className="text-xl font-medium text-pretty">
            <Link
              href={lessonPagePath(resume.course.slug, resume.lessonId)}
              className={stretchedLink}
            >
              {resume.title}
            </Link>
          </h3>
          {watched !== null ? (
            <>
              <span id="continue-watched" className="text-sm text-text-secondary">
                {t('watched', { percent: watched })}
              </span>
              <Progress value={watched} aria-labelledby="continue-watched" className="h-1.5" />
            </>
          ) : null}
        </div>
      </article>
    </section>
  );
}

/** A course of the student (mockup StudentHome): progress, where they are, and the way on. */
async function CourseCard({
  item,
  timeZone,
  certificate,
}: {
  item: HomeCourse;
  timeZone: string;
  certificate: CertificateDetail | null;
}) {
  const t = await getTranslations('web.learn.home');
  const format = await getFormatter();
  const { course, progress, completedAt, accessUntil, startedAt, prerequisiteTitle } = item;
  const lessons = course.modules.reduce((sum, module) => sum + module.lessons.length, 0);
  const next = progress.nextLessonId ? lessonPlace(course, progress.nextLessonId) : null;
  const day = (date: Date) => format.dateTime(date, { day: '2-digit', month: '2-digit', timeZone });

  let status: string;
  if (completedAt) status = t('status.completed', { date: day(completedAt) });
  else if (next)
    status = t('status.next', { percent: progress.percent, lesson: next.lesson.title });
  else if (progress.opensOn) {
    status = t('status.opens', {
      date: format.dateTime(calendarDate(progress.opensOn), {
        day: '2-digit',
        month: '2-digit',
        timeZone: 'UTC',
      }),
    });
  } else if (prerequisiteTitle) status = t('status.prerequisite', { course: prerequisiteTitle });
  else if (lessons === 0) status = t('status.empty');
  else status = t('progress', { percent: progress.percent });

  const resumeId = progress.resumeLessonId ?? progress.nextLessonId;
  const continuing = !completedAt && startedAt !== null && resumeId !== null;
  const href = continuing ? lessonPagePath(course.slug, resumeId) : coursePagePath(course.slug);
  const cta = completedAt ? t('cta.view') : continuing ? t('cta.continue') : t('cta.start');
  return (
    <article
      className={cn(
        'flex h-full flex-col overflow-hidden rounded-xl border border-border',
        cardFocus,
        'has-[a:focus-visible]:rounded-xl',
      )}
    >
      <div className="flex min-h-18 flex-col justify-between gap-2 bg-primary p-4 text-primary-foreground">
        <h3 className="text-xl leading-tight font-medium text-pretty">
          <Link href={href} className={stretchedLink}>
            {course.title}
          </Link>
        </h3>
        <p className="text-sm">
          {t('courseMeta', {
            modules: t('modules', { count: course.modules.length }),
            lessons: t('lessons', { count: lessons }),
          })}
        </p>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <Progress
          value={progress.percent}
          aria-label={t('progress', { percent: progress.percent })}
          className="h-1.5"
        />
        <p className="text-sm text-text-secondary">{status}</p>
        {accessUntil ? (
          <p className="text-sm font-medium">
            {t('accessUntil', {
              date: format.dateTime(accessUntil, {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                timeZone,
              }),
            })}
          </p>
        ) : null}
        <span className="mt-auto flex flex-wrap justify-end gap-x-5 gap-y-1 font-medium text-primary">
          {certificate ? (
            <Link
              href={ownCertificatePath(certificate.id)}
              aria-label={t('certificateOf', { course: course.title })}
              className="relative z-1 rounded-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t('cta.certificate')}
            </Link>
          ) : null}
          <span>{cta}</span>
        </span>
      </div>
    </article>
  );
}
