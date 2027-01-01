import { listComments } from '@openeduro/comments';
import {
  getLesson,
  getLessonContent,
  hasLessonContent,
  type CourseDetail,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  courseProgress,
  type LessonAvailability,
  type LessonProgressSummary,
} from '@openeduro/enrolments';
import { studentAssignment } from '@openeduro/assignments';
import { studentQuiz, type StudentQuiz } from '@openeduro/quizzes';
import type { PageDocument } from '@openeduro/page-document/document';
import { cn, Link } from '@openeduro/ui';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { lessonMediaBase } from '../../../../../../../lib/course-forms';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import {
  COMMENTS_PAGE_SIZE,
  commentViews,
  learnerCourse,
  learnerVisit,
  prerequisiteView,
  videoDurations,
  type CommentView,
  type Learner,
  type PrerequisiteView,
} from '../../../../../../../lib/learning';
import {
  calendarDate,
  coursePagePath,
  LEARN_HOME,
  lessonPagePath,
  lessonPlace,
  previewProgress,
  progressByLesson,
  type LessonPlace,
} from '../../../../../../../lib/learning-view';
import { lessonMediaView } from '../../../../../../../lib/lesson-media';
import { formatBytes, type StoredFileView } from '../../../../../../../lib/media-forms';
import type { StudentPlatform } from '../../../../../../../lib/student-platform';
import '@openeduro/theme-sdk/builder/builder.css';
import { PageView } from '@openeduro/theme-sdk/builder/page-view';
import {
  focusRing,
  LessonMarkIcon,
  LockCard,
  PageHeading,
  PreviewBanner,
} from '../../../../learning-parts';
import { PlatformClosed, PlatformNoAccess } from '../../../../platform-frame';
import { StudentShell } from '../../../../student-shell';
import type { StudentAssignmentView } from '../../../../../../../lib/assignment-forms';
import { studentAssignmentView } from '../../../../../../../lib/work-files';
import { LessonComments } from './lesson-comments';
import { LessonStage, StepLink, type StageMedia } from './lesson-stage';
import { StudentAssignmentScreen } from './student-assignment';
import { StudentQuizView } from './student-quiz';

type Params = Promise<{ slug: string; lessonId: string }>;

/** A lesson's own content (PLAN 2.3c, ADR 0031): its builder document and the stylesheet compiled when it was saved. */
interface LessonAbout {
  document: PageDocument;
  css: string;
}

/** What an open lesson shows: its media with signed links, its content, its files and its comments. */
interface LessonContent {
  media: StageMedia | null;
  about: LessonAbout | null;
  files: StoredFileView[];
  comments: CommentView[];
  commentTotal: number;
  /** What a quiz shows instead (ADR 0055), read at `now`. */
  quiz: { view: StudentQuiz; now: number } | null;
  /** What an assignment shows instead (ADR 0056). */
  assignment: StudentAssignmentView | null;
}

interface CourseLesson {
  kind: 'lesson';
  learner: Learner;
  course: CourseDetail;
  place: LessonPlace;
  byLesson: Map<string, LessonProgressSummary>;
  availability: LessonAvailability;
  progress: LessonProgressSummary | undefined;
  prerequisite: PrerequisiteView | null;
  content: LessonContent | null;
}

type LessonPageData =
  | { kind: 'closed'; area: StudentPlatform }
  | { kind: 'outsider'; area: StudentPlatform; email: string }
  | { kind: 'no-access'; learner: Learner; expiredAt: Date | null }
  | CourseLesson;

/** The lesson's video or audio as its kind plays it; signed links are made only for a lesson that may be opened. */
function stageMedia(
  kind: CourseDetail['modules'][number]['lessons'][number]['kind'],
  view: Awaited<ReturnType<typeof lessonMediaView>>,
): StageMedia | null {
  if (kind === 'audio') return view.audio ? { kind: 'audio', url: view.audio.url } : null;
  if (kind !== 'video') return null;
  const playback = view.video?.playback;
  if (!view.video || !playback) return { kind: 'video-pending' };
  const durationSeconds = view.video.durationSeconds;
  return playback.kind === 'embed'
    ? { kind: 'video-embed', url: playback.url, durationSeconds }
    : { kind: 'video-file', url: playback.url, durationSeconds };
}

/** The page's lesson for its visitor, read once per request (the title and the page). */
const loadLesson = cache(async (slug: string, lessonId: string): Promise<LessonPageData> => {
  const visit = await learnerVisit(lessonPagePath(slug, lessonId));
  if (visit.status === 'closed') return { kind: 'closed', area: visit.area };
  if (visit.status === 'outsider')
    return { kind: 'outsider', area: visit.area, email: visit.email };
  const { learner } = visit;
  const tenantId = learner.area.platform.id;
  const data = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const found = await learnerCourse(context, learner, slug);
    if (found.kind === 'no-access') {
      return { kind: 'no-access' as const, learner, expiredAt: found.expiredAt };
    }
    const { course, enrolment } = found;
    const place = lessonPlace(course, lessonId);
    if (!place) notFound();
    const progress = enrolment
      ? await courseProgress(context, {
          userId: learner.user.id,
          courseId: course.id,
          timeZone: learner.area.timeZone,
          durations: await videoDurations(context, [place.lesson]),
        })
      : previewProgress(course);
    const byLesson = progressByLesson(progress);
    const current = byLesson.get(place.lesson.id);
    const availability: LessonAvailability = current?.availability ?? {
      state: 'no-access',
      expiredAt: null,
    };
    const prerequisite =
      availability.state === 'prerequisite'
        ? await prerequisiteView(context, learner, availability.courseId)
        : null;
    let content:
      (Omit<LessonContent, 'comments'> & { raw: Awaited<ReturnType<typeof listComments>> }) | null =
      null;
    if (availability.state === 'available') {
      const detail = await getLesson(context, place.lesson.id);
      const view = detail ? await lessonMediaView(context, detail.media) : null;
      const saved = await getLessonContent(context, place.lesson.id);
      const quiz =
        place.lesson.kind === 'quiz'
          ? {
              view: await studentQuiz(context, await getBus(), {
                userId: learner.user.id,
                lessonId: place.lesson.id,
              }),
              now: Date.now(),
            }
          : null;
      const assignment =
        place.lesson.kind === 'assignment'
          ? await studentAssignmentView(
              context,
              await studentAssignment(context, {
                userId: learner.user.id,
                courseId: course.id,
                lessonId: place.lesson.id,
                timeZone: learner.area.timeZone,
              }),
            )
          : null;
      const comments = await listComments(context, place.lesson.id, { limit: COMMENTS_PAGE_SIZE });
      content = {
        media: view ? stageMedia(place.lesson.kind, view) : null,
        about:
          saved?.document && hasLessonContent(saved.document)
            ? { document: saved.document, css: saved.css }
            : null,
        files: view?.files ?? [],
        commentTotal: comments.total,
        raw: comments,
        quiz,
        assignment,
      };
    }
    return {
      kind: 'lesson' as const,
      learner,
      course,
      place,
      byLesson,
      availability,
      progress: current,
      prerequisite,
      content,
    };
  });
  if (data.kind !== 'lesson') return data;
  const { content } = data;
  // The authors' names live with the accounts, outside the platform's transaction.
  return {
    ...data,
    content: content
      ? {
          media: content.media,
          about: content.about,
          files: content.files,
          commentTotal: content.commentTotal,
          comments: await commentViews(learner, content.raw.items),
          quiz: content.quiz,
          assignment: content.assignment,
        }
      : null,
  };
});

async function lockTitle(data: CourseLesson): Promise<string> {
  const t = await getTranslations('web.learn');
  const format = await getFormatter();
  const { availability, prerequisite } = data;
  if (availability.state === 'locked') {
    return t('lesson.locked.dripTitle', {
      date: format.dateTime(calendarDate(availability.opensOn), {
        day: '2-digit',
        month: '2-digit',
        timeZone: 'UTC',
      }),
    });
  }
  if (availability.state === 'prerequisite' && prerequisite) {
    return t('course.prerequisite.title', { course: prerequisite.title });
  }
  return t('lesson.locked.noAccessTitle');
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug, lessonId } = await params;
  const data = await loadLesson(slug, lessonId);
  if (data.kind === 'lesson') {
    return { title: data.content ? data.place.lesson.title : await lockTitle(data) };
  }
  return { title: (await getTranslations('web.learn.lesson.locked'))('noAccessTitle') };
}

/**
 * Mockups `Lesson` and `LessonMobile` (PLAN 2.3b, 2.3c): the lesson's video (storage or Bunny) or audio, its place in
 * the course, completion, "O lekcji" (its content, then its files to download) and comments, beside the module's
 * program. A lesson that is not open yet, needs another course first, or is not the student's shows why instead. The
 * platform's owners and admins preview any lesson and may comment as the course's author. A quiz (mockup StudentQuiz,
 * ADR 0055) shows its questions or result instead, without comments, which would give its answers away; so does an
 * assignment (mockup StudentAssignment, ADR 0056), which shows its instructions and the student's work.
 */
export default async function StudentLessonPage({ params }: { params: Params }) {
  const { slug, lessonId } = await params;
  const data = await loadLesson(slug, lessonId);
  if (data.kind === 'closed') return <PlatformClosed area={data.area} />;
  if (data.kind === 'outsider') return <PlatformNoAccess area={data.area} email={data.email} />;
  if (data.kind === 'no-access')
    return <LessonNoAccess learner={data.learner} expiredAt={data.expiredAt} />;
  const t = await getTranslations('web.learn');
  const { learner, course, content } = data;
  return (
    <StudentShell area={learner.area} user={learner.user} wide>
      {learner.preview ? <PreviewBanner /> : null}
      <PageHeading
        backLabel={t('lesson.back', { course: course.title })}
        crumbs={[
          { label: t('course.myCourses'), href: LEARN_HOME },
          { label: course.title, href: coursePagePath(course.slug) },
        ]}
      />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[3_1_560px] flex-col gap-5">
          {content ? <OpenLesson data={data} content={content} /> : <LockedLesson data={data} />}
        </div>
        <ModuleProgram data={data} />
      </div>
    </StudentShell>
  );
}

/** The lesson the learner may open: the stage, the files and the comments. */
async function OpenLesson({ data, content }: { data: CourseLesson; content: LessonContent }) {
  const t = await getTranslations('web.learn.lesson');
  const { learner, course, place, progress } = data;
  const heading = (
    <>
      <span className="text-sm text-text-secondary">
        {t('place', {
          module: place.moduleNumber,
          lesson: place.lessonNumber,
          total: place.lessonsInModule,
        })}
      </span>
      <h1 className="text-xl leading-tight font-semibold text-pretty sm:text-2xl">
        {place.lesson.title}
      </h1>
    </>
  );
  const task = content.quiz ? (
    <StudentQuizView
      quiz={content.quiz.view}
      now={content.quiz.now}
      courseId={course.id}
      lessonId={place.lesson.id}
      programHref={coursePagePath(course.slug)}
      preview={learner.preview}
    />
  ) : content.assignment ? (
    <StudentAssignmentScreen
      assignment={content.assignment}
      courseId={course.id}
      lessonId={place.lesson.id}
      programHref={coursePagePath(course.slug)}
      preview={learner.preview}
      timeZone={learner.area.timeZone}
    />
  ) : null;
  if (task) {
    return (
      <>
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="min-w-0">{heading}</div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
            <StepLink
              href={place.previousId ? lessonPagePath(course.slug, place.previousId) : null}
            >
              {t('previous')}
            </StepLink>
            <StepLink href={place.nextId ? lessonPagePath(course.slug, place.nextId) : null}>
              {t('next')}
            </StepLink>
          </div>
        </div>
        {task}
      </>
    );
  }
  return (
    <>
      <LessonStage
        courseId={course.id}
        lessonId={place.lesson.id}
        title={place.lesson.title}
        heading={heading}
        media={content.media}
        completion={place.lesson.completion}
        initial={{
          completed: progress?.completed ?? false,
          watchedPercent: progress?.watchedPercent ?? null,
          positionSeconds: progress?.positionSeconds ?? 0,
        }}
        preview={learner.preview}
        previousHref={place.previousId ? lessonPagePath(course.slug, place.previousId) : null}
        nextHref={place.nextId ? lessonPagePath(course.slug, place.nextId) : null}
      />
      {content.about ? (
        <AboutLesson lessonId={place.lesson.id} about={content.about} files={content.files} />
      ) : content.files.length > 0 ? (
        <LessonFiles files={content.files} />
      ) : null}
      <LessonComments
        courseId={course.id}
        lessonId={place.lesson.id}
        initialComments={content.comments}
        initialTotal={content.commentTotal}
        now={new Date()}
        timeZone={learner.area.timeZone}
      />
    </>
  );
}

/**
 * "O lekcji" (mockups Lesson, LessonMobile; PLAN 2.3c, ADR 0031): the lesson's content as the builder renders it, with
 * the stylesheet compiled when it was saved, then the files to download. The content sits in a plain container (the
 * student area has its main landmark) in a wrapper that paints nothing outside its box (`contain: paint`, with its
 * headings' scale, student-area.css), and its images come from `/learn/media/<lesson>`, which checks the student's
 * access again.
 */
async function AboutLesson({
  lessonId,
  about,
  files,
}: {
  lessonId: string;
  about: LessonAbout;
  files: StoredFileView[];
}) {
  const t = await getTranslations('web.learn.lesson');
  return (
    <section
      aria-labelledby="lesson-about"
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-border p-5"
    >
      <h2 id="lesson-about" className="text-base font-semibold">
        {t('about')}
      </h2>
      <div className="oe-lesson-content min-w-0">
        <PageView
          variant="lesson"
          document={about.document}
          css={about.css}
          mediaBase={lessonMediaBase(lessonId)}
        />
      </div>
      {files.length > 0 ? <FileLinks files={files} label={t('files')} /> : null}
    </section>
  );
}

/** "Materiały do pobrania": signed links to the lesson's files, with their names and sizes. */
async function LessonFiles({ files }: { files: StoredFileView[] }) {
  const t = await getTranslations('web.learn.lesson');
  return (
    <section
      aria-labelledby="lesson-files"
      className="flex flex-col gap-3 rounded-xl border border-border p-5"
    >
      <h2 id="lesson-files" className="text-base font-semibold">
        {t('files')}
      </h2>
      <FileLinks files={files} />
    </section>
  );
}

/** The links to the lesson's files; named by `label` when no heading names them. */
async function FileLinks({ files, label }: { files: StoredFileView[]; label?: string }) {
  const t = await getTranslations('web.learn.lesson');
  const locale = await getLocale();
  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {files.map((file) => (
        <li key={file.id}>
          <a
            href={file.url}
            download={file.name}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 font-medium text-primary hover:bg-surface-muted',
              focusRing,
            )}
          >
            <Download className="size-4" aria-hidden="true" />
            {t('file', { name: file.name, size: formatBytes(file.size, locale) })}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The lesson cannot be opened now (mockup Lesson, "drip" and "brak"; the prerequisite): why, and the way back. */
async function LockedLesson({ data }: { data: CourseLesson }) {
  const t = await getTranslations('web.learn');
  const format = await getFormatter();
  const { availability, prerequisite, course, learner } = data;
  const title = await lockTitle(data);
  if (availability.state === 'locked') {
    return (
      <LockCard
        title={title}
        text={t('lesson.locked.dripText')}
        href={coursePagePath(course.slug)}
        cta={t('lesson.locked.dripCta')}
      />
    );
  }
  if (availability.state === 'prerequisite') {
    return (
      <LockCard
        title={title}
        text={t('course.prerequisite.text')}
        {...(prerequisite?.slug
          ? {
              href: coursePagePath(prerequisite.slug),
              cta: t('course.prerequisite.cta', { course: prerequisite.title }),
            }
          : {})}
      />
    );
  }
  const expiredAt = availability.state === 'no-access' ? availability.expiredAt : null;
  return (
    <LockCard
      title={title}
      text={
        expiredAt
          ? t('lesson.locked.expiredText', {
              date: format.dateTime(expiredAt, {
                day: '2-digit',
                month: '2-digit',
                timeZone: learner.area.timeZone,
              }),
            })
          : t('lesson.locked.noAccessText')
      }
      href={LEARN_HOME}
      cta={t('lesson.locked.noAccessCta')}
    />
  );
}

/** The course is not the student's (any more): only the card, nothing of the course. */
async function LessonNoAccess({
  learner,
  expiredAt,
}: {
  learner: Learner;
  expiredAt: Date | null;
}) {
  const t = await getTranslations('web.learn.lesson.locked');
  const format = await getFormatter();
  return (
    <StudentShell area={learner.area} user={learner.user}>
      <LockCard
        title={t('noAccessTitle')}
        text={
          expiredAt
            ? t('expiredText', {
                date: format.dateTime(expiredAt, {
                  day: '2-digit',
                  month: '2-digit',
                  timeZone: learner.area.timeZone,
                }),
              })
            : t('noAccessText')
        }
        href={LEARN_HOME}
        cta={t('noAccessCta')}
      />
    </StudentShell>
  );
}

/** "Program modułu" (mockup Lesson): the module's lessons with ✓, ▶ for this one, ○, and "Cały program →". */
async function ModuleProgram({ data }: { data: CourseLesson }) {
  const t = await getTranslations('web.learn');
  const format = await getFormatter();
  const { course, place, byLesson } = data;
  const module = course.modules.find((each) => each.id === place.moduleId);
  if (!module) return null;
  return (
    <aside
      aria-label={t('lesson.program')}
      className="flex w-full flex-[1_1_260px] flex-col gap-1 rounded-xl border border-border p-3"
    >
      <h2 className="px-3 py-1 font-semibold">
        {t('course.module', { number: place.moduleNumber, title: module.title })}
      </h2>
      <ul className="flex flex-col gap-1">
        {module.lessons.map((lesson) => {
          const progress = byLesson.get(lesson.id);
          const current = lesson.id === place.lesson.id;
          const open = progress?.availability.state === 'available';
          const mark = current
            ? 'in-progress'
            : !open
              ? 'locked'
              : progress?.completed
                ? 'completed'
                : 'todo';
          const row = cn(
            'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm',
            current && 'bg-accent font-semibold text-accent-foreground',
            !current && mark === 'completed' && 'text-success-foreground',
            !current && mark !== 'completed' && 'text-text-secondary',
          );
          // The current lesson shows ▶, named by where the student is in it.
          const state = current ? (progress?.completed ? 'completed' : 'in-progress') : mark;
          const availability = progress?.availability;
          const content = (
            <>
              <LessonMarkIcon
                mark={mark}
                label={t(`course.marks.${state}`)}
                className="size-6 border-0"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-pretty">{lesson.title}</span>
                {availability?.state === 'locked' ? (
                  <span className="text-xs">
                    {t('course.availableFrom', {
                      date: format.dateTime(calendarDate(availability.opensOn), {
                        day: '2-digit',
                        month: '2-digit',
                        timeZone: 'UTC',
                      }),
                    })}
                  </span>
                ) : null}
              </span>
            </>
          );
          return (
            <li key={lesson.id}>
              {open || current ? (
                <Link
                  href={lessonPagePath(course.slug, lesson.id)}
                  aria-current={current ? 'page' : undefined}
                  className={cn(row, !current && 'hover:bg-surface-muted', focusRing)}
                >
                  {content}
                </Link>
              ) : (
                <div aria-disabled="true" className={row}>
                  {content}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Link
        href={coursePagePath(course.slug)}
        className={cn(
          'rounded-lg px-3 py-2 text-sm font-medium text-primary hover:bg-surface-muted',
          focusRing,
        )}
      >
        {t('lesson.wholeProgram')}
      </Link>
    </aside>
  );
}
