'use client';

import type { CourseDetail } from '@openeduro/courses';
import type { AttemptDetail, AttemptSummary } from '@openeduro/quizzes';
import { COMMENT_MAX_LENGTH, MARKS, isAnswered } from '@openeduro/quizzes/rules';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  EmptyState,
  FormField,
  Link,
  RadioCards,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
  type BadgeProps,
} from '@openeduro/ui';
import { ChevronLeft, ChevronRight, ClipboardCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import {
  gradesPayload,
  gradingHref,
  markOf,
  ungraded,
  type GradeDraft,
} from '../../../../../../../lib/quiz-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { QuizAnswers } from '../../../../../quiz-parts';
import { CourseHeader } from '../course-header';
import { allowAttemptAction, gradeAttemptAction, type GradingResult } from './actions';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

const BADGES: Record<AttemptSummary['status'], NonNullable<BadgeProps['variant']>> = {
  passed: 'success',
  failed: 'warning',
  waiting: 'info',
};

/** Mockup `Grading`: the list on the left, the chosen attempt on the right. */
export function CourseGrading({
  course,
  titles,
  names,
  attempts,
  total,
  waiting,
  all,
  page,
  pages,
  attempt,
  canGrade,
  now,
  timeZone,
}: {
  course: CourseDetail;
  /** The quizzes' titles by lesson. */
  titles: Readonly<Record<string, string>>;
  /** The students' names; none for an account that is gone. */
  names: Readonly<Record<string, string>>;
  attempts: readonly AttemptSummary[];
  total: number;
  /** How many wait for a grade. */
  waiting: number;
  all: boolean;
  page: number;
  pages: number;
  attempt: AttemptDetail | null;
  /** Owners and admins grade; the rest of the team reads. */
  canGrade: boolean;
  now: Date;
  timeZone: string;
}) {
  const t = useTranslations('web.grading');
  const format = useFormatter();
  // A saved grade takes its attempt off the list: the focus goes to the next one, or to the text that says it is empty.
  const gradedRef = useRef(false);
  const nextRef = useRef<HTMLHeadingElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  const attemptId = attempt?.id;
  useEffect(() => {
    if (!gradedRef.current) return;
    gradedRef.current = false;
    (nextRef.current ?? emptyRef.current)?.focus();
  }, [attemptId]);
  const nameOf = (userId: string) => names[userId] ?? t('gone');
  const href = (next: Parameters<typeof gradingHref>[1]) => gradingHref(course.id, next);
  if (Object.keys(titles).length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <CourseHeader course={course} tab="grading" />
        <EmptyState
          icon={<ClipboardCheck />}
          title={t('noQuizzes')}
          description={t('noQuizzesText')}
          action={
            <Button asChild>
              <Link href={`/admin/courses/${course.id}`}>{t('toProgram')}</Link>
            </Button>
          }
        />
      </div>
    );
  }
  const filters = [
    { all: false, label: t('filters.waiting', { count: waiting }) },
    { all: true, label: t('filters.all') },
  ];
  return (
    <div className="flex flex-col gap-6">
      <CourseHeader course={course} tab="grading" />
      <ul aria-label={t('filter')} className="flex flex-wrap gap-2">
        {filters.map((filter) => (
          <li key={filter.label}>
            <Link
              href={href({ all: filter.all })}
              aria-current={filter.all === all ? 'true' : undefined}
              className={cn(
                'block rounded-full border px-3 py-1.5 text-sm font-medium',
                focusRing,
                filter.all === all
                  ? 'border-primary bg-accent text-accent-foreground'
                  : 'border-border bg-surface text-text-secondary hover:text-text-primary',
              )}
            >
              {filter.label}
            </Link>
          </li>
        ))}
      </ul>
      {total === 0 && !attempt ? (
        <div ref={emptyRef} tabIndex={-1} className="outline-none">
          <EmptyState
            icon={<ClipboardCheck />}
            title={t(all ? 'emptyAll' : 'emptyWaiting')}
            description={t(all ? 'emptyAllText' : 'emptyWaitingText')}
          />
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-3">
            <ul
              aria-label={t('list')}
              className="divide-y divide-border rounded-lg border border-border bg-surface"
            >
              {attempts.map((each) => (
                <li key={each.id}>
                  <Link
                    href={href({ all, page, attemptId: each.id })}
                    aria-current={each.id === attempt?.id ? 'true' : undefined}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-lg px-4 py-3 hover:bg-surface-muted',
                      focusRing,
                      each.id === attempt?.id && 'bg-accent text-accent-foreground hover:bg-accent',
                    )}
                  >
                    <span className="font-medium">{nameOf(each.userId)}</span>
                    <span className="text-sm">
                      {t('row', {
                        quiz: titles[each.lessonId] ?? '',
                        time: format.relativeTime(each.sentAt, now),
                      })}
                    </span>
                    {all ? <StatusBadge attempt={each} /> : null}
                  </Link>
                </li>
              ))}
            </ul>
            {pages > 1 ? (
              <nav
                aria-label={t('list')}
                className="flex items-center justify-end gap-2 text-sm text-text-secondary"
              >
                <span>{t('page', { current: page, total: pages })}</span>
                <PageLink
                  href={page > 1 ? href({ all, page: page - 1 }) : null}
                  label={t('previous')}
                >
                  <ChevronLeft aria-hidden="true" />
                </PageLink>
                <PageLink
                  href={page < pages ? href({ all, page: page + 1 }) : null}
                  label={t('next')}
                >
                  <ChevronRight aria-hidden="true" />
                </PageLink>
              </nav>
            ) : null}
          </div>
          {attempt ? (
            <AttemptCard
              key={attempt.id}
              attempt={attempt}
              title={t('detail', {
                name: nameOf(attempt.userId),
                quiz: titles[attempt.lessonId] ?? '',
              })}
              sent={t('sentAt', {
                date: format.dateTime(attempt.sentAt, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone,
                }),
                number: attempt.number,
              })}
              canGrade={canGrade}
              nextHref={href({ all, page })}
              titleRef={nextRef}
              onGraded={() => {
                gradedRef.current = true;
              }}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ attempt }: { attempt: AttemptSummary }) {
  const t = useTranslations('web.grading.status');
  return (
    <Badge variant={BADGES[attempt.status]}>
      {t(attempt.status, { percent: attempt.percent })}
    </Badge>
  );
}

function PageLink({
  href,
  label,
  children,
}: {
  href: string | null;
  label: string;
  children: React.ReactNode;
}) {
  return href ? (
    <Button variant="outline" size="icon" asChild>
      <Link href={href} aria-label={label}>
        {children}
      </Link>
    </Button>
  ) : (
    <Button variant="outline" size="icon" aria-label={label} disabled>
      {children}
    </Button>
  );
}

/** The chosen attempt: every answer, with a grade and a comment for the open ones. */
function AttemptCard({
  attempt,
  title,
  sent,
  canGrade,
  nextHref,
  titleRef,
  onGraded,
}: {
  attempt: AttemptDetail;
  title: string;
  sent: string;
  canGrade: boolean;
  /** The list again, where the next attempt is chosen once this one is graded. */
  nextHref: string;
  titleRef: RefObject<HTMLHeadingElement | null>;
  /** Before the next attempt takes this one's place. */
  onGraded: () => void;
}) {
  const t = useTranslations('web.grading');
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [drafts, setDrafts] = useState<Record<string, GradeDraft>>(() =>
    Object.fromEntries(
      attempt.questions
        .filter((each) => each.type === 'open' && isAnswered(each, each.given ?? undefined))
        .map(({ id, grade }) => [id, { mark: grade?.mark ?? '', comment: grade?.comment ?? '' }]),
    ),
  );
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<(GradingResult & { ok: false })['notice']>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const missing = submitted ? ungraded(drafts) : [];
  const gradable = canGrade && Object.keys(drafts).length > 0;

  async function run(action: () => Promise<GradingResult>, done: string): Promise<boolean> {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await action().catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(done);
      return true;
    }
    setNotice(result?.notice ?? 'unexpected');
    return false;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (ungraded(drafts).length > 0) {
      focusFirstInvalid();
      return;
    }
    const saved = await run(
      () => gradeAttemptAction(attempt.id, gradesPayload(drafts)),
      t('saved'),
    );
    if (saved && attempt.status === 'waiting') {
      onGraded();
      router.push(nextHref);
    }
  }

  const change = (id: string, next: Partial<GradeDraft>) =>
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] ?? { mark: '', comment: '' }), ...next },
    }));

  return (
    <Card aria-labelledby={`${ids}-title`} className="min-w-0">
      <CardHeader>
        <CardTitle id={`${ids}-title`} ref={titleRef} tabIndex={-1} className="outline-none">
          {title}
        </CardTitle>
        <p className="text-sm text-text-secondary">{sent}</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <StatusBadge attempt={attempt} />
          <span>{t('resultNow', { percent: attempt.percent, pass: attempt.pass })}</span>
        </div>
      </CardHeader>
      <CardContent>
        <form ref={formRef} noValidate onSubmit={save} className="flex flex-col gap-4">
          {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
          {canGrade && attempt.mayAllow ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-surface-muted p-3">
              <p className="text-sm">{t('allowHint')}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  // The button goes with the refusal: the focus stays with the attempt.
                  if (await run(() => allowAttemptAction(attempt.id), t('allowed'))) {
                    titleRef.current?.focus();
                  }
                }}
              >
                {t('allow')}
              </Button>
            </div>
          ) : null}
          <QuizAnswers
            questions={attempt.questions}
            waiting={attempt.status === 'waiting'}
            own={false}
            controls={
              gradable
                ? ({ id }) => {
                    const draft = drafts[id];
                    if (!draft) return null;
                    const wrong = missing.includes(id);
                    return (
                      <div className="flex flex-col gap-4 border-t border-border pt-4">
                        <div className="flex flex-col gap-2">
                          <span id={`${ids}-${id}-mark`} className="text-sm font-medium">
                            <RequiredLabel>{t('mark')}</RequiredLabel>
                          </span>
                          <RadioCards
                            aria-labelledby={`${ids}-${id}-mark`}
                            aria-invalid={wrong || undefined}
                            aria-describedby={wrong ? `${ids}-${id}-error` : undefined}
                            value={draft.mark}
                            onValueChange={(mark) => change(id, { mark: markOf(mark) })}
                            options={MARKS.map((mark) => ({
                              value: mark,
                              title: t(`marks.${mark}`),
                            }))}
                            className="sm:grid-cols-3"
                          />
                          {wrong ? (
                            <p id={`${ids}-${id}-error`} className="text-sm text-danger-foreground">
                              {t('markRequired')}
                            </p>
                          ) : null}
                        </div>
                        <FormField
                          id={`${ids}-${id}-comment`}
                          label={t('comment')}
                          hint={t('commentHint')}
                        >
                          {(field) => (
                            <Textarea
                              {...field}
                              maxLength={COMMENT_MAX_LENGTH}
                              value={draft.comment}
                              onChange={(event) => change(id, { comment: event.target.value })}
                            />
                          )}
                        </FormField>
                      </div>
                    );
                  }
                : undefined
            }
          />
          {gradable ? (
            <div className="flex justify-end">
              <Button type="submit" aria-busy={pending || undefined}>
                {t('save')}
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
