import {
  currentCertificate,
  getCourseCertificate,
  studentCertificates,
  waitsForName,
} from '@openeduro/certificates';
import type { CourseDetail, LessonSummary } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  courseProgress,
  type CourseProgress,
  type LessonProgressSummary,
} from '@openeduro/enrolments';
import { questionCounts } from '@openeduro/quizzes';
import { cn, Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getFormatter, getTranslations } from 'next-intl/server';
import { cache } from 'react';
import { getOrm } from '../../../../../lib/db';
import { courseCertificatePath } from '../../../../../lib/certificate-forms';
import type { StudentPlatform } from '../../../../../lib/student-platform';
import {
  learnerCourse,
  learnerVisit,
  prerequisiteView,
  videoDurations,
  type Learner,
  type PrerequisiteView,
} from '../../../../../lib/learning';
import {
  calendarDate,
  coursePagePath,
  LEARN_HOME,
  lessonMark,
  lessonPagePath,
  moduleSummary,
  previewProgress,
  progressByLesson,
} from '../../../../../lib/learning-view';
import { formatDuration } from '../../../../../lib/media-forms';
import {
  CourseTabs,
  focusRing,
  LessonMarkIcon,
  LockCard,
  PageHeading,
  PreviewBanner,
} from '../../learning-parts';
import { PlatformClosed, PlatformNoAccess } from '../../platform-frame';
import { StudentShell } from '../../student-shell';

type Params = Promise<{ slug: string }>;

interface OpenCourse {
  kind: 'open';
  learner: Learner;
  course: CourseDetail;
  accessUntil: Date | null;
  completedAt: Date | null;
  progress: CourseProgress;
  durations: Record<string, number>;
  /** How many questions each quiz asks, by lesson. */
  questions: ReadonlyMap<string, number>;
  prerequisite: PrerequisiteView | null;
  /** The course's certificate for this student: `offered` while there is none yet; null when the course has none. */
  certificate: 'ready' | 'name' | 'offered' | null;
}

type CoursePageData =
  | { kind: 'closed'; area: StudentPlatform }
  | { kind: 'outsider'; area: StudentPlatform; email: string }
  | { kind: 'no-access'; learner: Learner; expiredAt: Date | null }
  | OpenCourse;

/** The page's course for its visitor, read once per request (the title and the page). */
const loadCourse = cache(async (slug: string): Promise<CoursePageData> => {
  const visit = await learnerVisit(coursePagePath(slug));
  if (visit.status === 'closed') return { kind: 'closed', area: visit.area };
  if (visit.status === 'outsider')
    return { kind: 'outsider', area: visit.area, email: visit.email };
  const { learner } = visit;
  const tenantId = learner.area.platform.id;
  return withTenant(await getOrm(), tenantId, async (em): Promise<CoursePageData> => {
    const context = { em, tenantId };
    const found = await learnerCourse(context, learner, slug);
    if (found.kind === 'no-access')
      return { kind: 'no-access', learner, expiredAt: found.expiredAt };
    const { course, enrolment } = found;
    const durations = await videoDurations(
      context,
      course.modules.flatMap((module) => module.lessons),
    );
    const questions = await questionCounts(
      context,
      course.modules.flatMap((module) => module.lessons.map(({ id }) => id)),
    );
    const progress = enrolment
      ? await courseProgress(context, {
          userId: learner.user.id,
          courseId: course.id,
          timeZone: learner.area.timeZone,
          durations,
        })
      : previewProgress(course);
    const refused = progress.lessons[0]?.availability;
    const prerequisite =
      refused?.state === 'prerequisite'
        ? await prerequisiteView(context, learner, refused.courseId)
        : null;
    const userId = learner.user.id;
    const own = learner.preview ? [] : await studentCertificates(context, userId);
    const settings = await getCourseCertificate(context, course.id);
    let certificate: OpenCourse['certificate'] = settings?.settings.enabled ? 'offered' : null;
    if (currentCertificate(own, course.id)?.revokedAt === null) certificate = 'ready';
    else if (certificate && (await waitsForName(context, { courseId: course.id, userId }))) {
      certificate = 'name';
    }
    return {
      kind: 'open',
      learner,
      course,
      accessUntil: enrolment?.accessUntil ?? null,
      completedAt: enrolment?.completedAt ?? null,
      progress,
      durations,
      questions,
      prerequisite,
      certificate,
    };
  });
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const data = await loadCourse((await params).slug);
  if (data.kind === 'open') return { title: data.course.title };
  return { title: (await getTranslations('web.learn.course'))('noAccessTitle') };
}

/**
 * Mockup `StudentCourse` (PLAN 2.3b): the course's program with the student's progress, what opens when, and the way
 * on, with the tab "Certyfikat" (ADR 0057). Without the "Społeczność" tab (its phase) and the creator's name. A course that is not the student's shows the no-access card; the platform's owners and
 * admins preview any course.
 */
export default async function StudentCoursePage({ params }: { params: Params }) {
  const data = await loadCourse((await params).slug);
  if (data.kind === 'closed') return <PlatformClosed area={data.area} />;
  if (data.kind === 'outsider') return <PlatformNoAccess area={data.area} email={data.email} />;
  if (data.kind === 'no-access') {
    return <CourseNoAccess learner={data.learner} expiredAt={data.expiredAt} />;
  }
  const t = await getTranslations('web.learn.course');
  const { learner, course, progress, prerequisite } = data;
  const byLesson = progressByLesson(progress);
  return (
    <StudentShell area={learner.area} user={learner.user}>
      {learner.preview ? <PreviewBanner /> : null}
      <PageHeading
        backLabel={t('back')}
        crumbs={[{ label: t('myCourses'), href: LEARN_HOME }, { label: course.title }]}
        title={course.title}
      />
      {data.certificate ? <CourseTabs slug={course.slug} tab="program" /> : null}
      <CourseHero data={data} />
      {prerequisite ? (
        <LockCard
          headingLevel={2}
          title={t('prerequisite.title', { course: prerequisite.title })}
          text={t('prerequisite.text')}
          {...(prerequisite.slug
            ? {
                href: coursePagePath(prerequisite.slug),
                cta: t('prerequisite.cta', { course: prerequisite.title }),
              }
            : {})}
        />
      ) : null}
      {progress.total === 0 ? (
        <p className="text-text-secondary">{t('empty')}</p>
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          {course.modules.map((module, index) => (
            <ModuleSection
              key={module.id}
              number={index + 1}
              title={module.title}
              id={module.id}
              lessons={module.lessons}
              slug={course.slug}
              byLesson={byLesson}
              durations={data.durations}
              questions={data.questions}
            />
          ))}
        </div>
      )}
    </StudentShell>
  );
}

/** The course is not the student's (any more): the card of mockup Lesson's "brak" variant, for the whole course. */
async function CourseNoAccess({
  learner,
  expiredAt,
}: {
  learner: Learner;
  expiredAt: Date | null;
}) {
  const t = await getTranslations('web.learn');
  const format = await getFormatter();
  const date = expiredAt
    ? format.dateTime(expiredAt, {
        day: '2-digit',
        month: '2-digit',
        timeZone: learner.area.timeZone,
      })
    : null;
  return (
    <StudentShell area={learner.area} user={learner.user}>
      <LockCard
        title={t('course.noAccessTitle')}
        text={date ? t('lesson.locked.expiredText', { date }) : t('lesson.locked.noAccessText')}
        href={LEARN_HOME}
        cta={t('lesson.locked.noAccessCta')}
      />
    </StudentShell>
  );
}

const heroButton =
  'inline-flex h-10 items-center rounded-lg bg-surface px-5 font-semibold text-primary hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground';

/** The course's banner in the brand colour (mockup StudentCourse): access, progress and the way on. */
async function CourseHero({ data }: { data: OpenCourse }) {
  const t = await getTranslations('web.learn.course');
  const format = await getFormatter();
  const { learner, course, progress, accessUntil, completedAt, prerequisite, certificate } = data;
  const timeZone = learner.area.timeZone;
  const access = learner.preview
    ? t('access.preview')
    : accessUntil
      ? t('access.until', {
          date: format.dateTime(accessUntil, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            timeZone,
          }),
        })
      : t('access.lifetime');
  const started =
    progress.completedCount > 0 ||
    progress.lessons.some((each) => each.positionSeconds > 0 || (each.watchedPercent ?? 0) > 0);
  const nextLessonId = progress.resumeLessonId ?? progress.nextLessonId;
  let action = null;
  if (completedAt) {
    action = (
      <span className="flex flex-wrap items-center gap-4 font-medium">
        {t('completed', {
          date: format.dateTime(completedAt, { day: '2-digit', month: '2-digit', timeZone }),
        })}
        {certificate === 'ready' || certificate === 'name' ? (
          <Link href={courseCertificatePath(course.slug)} className={heroButton}>
            {t(certificate === 'ready' ? 'certificate.see' : 'certificate.claim')}
          </Link>
        ) : null}
      </span>
    );
  } else if (nextLessonId && !prerequisite) {
    action = (
      <Link href={lessonPagePath(course.slug, nextLessonId)} className={heroButton}>
        {started ? t('continue') : t('start')}
      </Link>
    );
  } else if (progress.opensOn) {
    action = (
      <span className="font-medium">
        {t('opens', {
          date: format.dateTime(calendarDate(progress.opensOn), {
            day: '2-digit',
            month: '2-digit',
            timeZone: 'UTC',
          }),
        })}
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl bg-primary p-6 text-primary-foreground">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm">{access}</span>
        <p
          aria-hidden="true"
          className="text-2xl font-medium text-pretty sm:text-[28px] sm:leading-tight"
        >
          {course.title}
        </p>
        <span>
          {t('summary', {
            percent: progress.percent,
            completed: progress.completedCount,
            total: progress.total,
          })}
        </span>
      </div>
      {action}
    </div>
  );
}

/** "Moduł N · Tytuł" with "X z Y" or "od DD.MM", and its lessons. */
async function ModuleSection({
  number,
  title,
  id,
  lessons,
  slug,
  byLesson,
  durations,
  questions,
}: {
  number: number;
  title: string;
  id: string;
  lessons: readonly LessonSummary[];
  slug: string;
  byLesson: ReadonlyMap<string, LessonProgressSummary>;
  durations: Record<string, number>;
  questions: ReadonlyMap<string, number>;
}) {
  const t = await getTranslations('web.learn.course');
  const format = await getFormatter();
  const summary = moduleSummary(lessons.map((lesson) => byLesson.get(lesson.id)));
  const headingId = `module-${id}`;
  return (
    <section aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-4 border-b border-primary pb-2.5">
        <h2 id={headingId} className="text-xl font-medium text-primary">
          {t('module', { number, title })}
        </h2>
        <span className="shrink-0 text-sm text-text-secondary">
          {summary.kind === 'opens'
            ? t('moduleOpens', {
                date: format.dateTime(calendarDate(summary.opensOn), {
                  day: '2-digit',
                  month: '2-digit',
                  timeZone: 'UTC',
                }),
              })
            : t('moduleCount', { completed: summary.completed, total: summary.total })}
        </span>
      </div>
      <ul>
        {lessons.map((lesson) => (
          <li key={lesson.id} className="border-t border-border first:border-t-0">
            <LessonRow
              lesson={lesson}
              slug={slug}
              byLesson={byLesson}
              durations={durations}
              questions={questions}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A lesson of the program: its mark, title and kind (with the video's length or the quiz's questions), or when it opens. */
async function LessonRow({
  lesson,
  slug,
  byLesson,
  durations,
  questions,
}: {
  lesson: LessonSummary;
  slug: string;
  byLesson: ReadonlyMap<string, LessonProgressSummary>;
  durations: Record<string, number>;
  questions: ReadonlyMap<string, number>;
}) {
  const t = await getTranslations('web.learn.course');
  const format = await getFormatter();
  const progress = byLesson.get(lesson.id);
  const mark = lessonMark(progress);
  const kind = t(`kinds.${lesson.kind}`);
  const duration = lesson.videoId ? durations[lesson.videoId] : undefined;
  let meta = kind;
  if (progress?.availability.state === 'locked') {
    meta = t('availableFrom', {
      date: format.dateTime(calendarDate(progress.availability.opensOn), {
        day: '2-digit',
        month: '2-digit',
        timeZone: 'UTC',
      }),
    });
  } else if (lesson.kind === 'quiz') {
    const count = questions.get(lesson.id);
    if (count) meta = t('questions', { kind, count });
  } else if (lesson.kind === 'video' && duration) {
    meta =
      mark === 'in-progress' && progress && progress.positionSeconds > 0
        ? t('position', {
            kind,
            position: formatDuration(progress.positionSeconds),
            duration: formatDuration(duration),
          })
        : t('duration', { kind, duration: formatDuration(duration) });
  }
  const content = (
    <>
      <LessonMarkIcon mark={mark} label={t(`marks.${mark}`)} />
      <span className="min-w-0 flex-1 text-pretty">{lesson.title}</span>
      <span className="shrink-0 text-sm font-normal text-text-secondary">{meta}</span>
    </>
  );
  if (mark === 'locked') {
    return (
      <div
        aria-disabled="true"
        className="flex items-center gap-4 px-2 py-3 font-medium text-text-secondary"
      >
        {content}
      </div>
    );
  }
  return (
    <Link
      href={lessonPagePath(slug, lesson.id)}
      className={cn(
        'flex items-center gap-4 rounded-md px-2 py-3 font-medium text-text-primary hover:bg-surface-muted',
        mark === 'in-progress' && 'bg-accent font-semibold hover:bg-accent',
        focusRing,
      )}
    >
      {content}
    </Link>
  );
}
