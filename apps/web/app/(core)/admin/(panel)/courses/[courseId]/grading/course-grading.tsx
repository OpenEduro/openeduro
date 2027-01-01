'use client';

import type { SubmissionSummary } from '@openeduro/assignments';
import type { CourseDetail } from '@openeduro/courses';
import type { AttemptDetail, AttemptSummary } from '@openeduro/quizzes';
import { Button, cn, EmptyState, Link } from '@openeduro/ui';
import { ChevronLeft, ChevronRight, ClipboardCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { workResult, type SubmissionView } from '../../../../../../../lib/assignment-forms';
import { gradingHref, type GradingKind } from '../../../../../../../lib/quiz-forms';
import { CourseHeader } from '../course-header';
import { AttemptBadge, AttemptCard } from './attempt-card';
import { WorkBadges, WorkCard } from './work-card';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** What is listed and what is chosen: students' work for assignments, or their attempts at quizzes. */
export type Graded =
  | { kind: 'assignments'; rows: readonly SubmissionSummary[]; chosen: SubmissionView | null }
  | { kind: 'quizzes'; rows: readonly AttemptSummary[]; chosen: AttemptDetail | null };

/** Mockup `Grading`: the list on the left, the chosen work or attempt on the right. */
export function CourseGrading({
  course,
  titles,
  names,
  kinds,
  graded,
  total,
  waiting,
  all,
  page,
  pages,
  canGrade,
  now,
  timeZone,
}: {
  course: CourseDetail;
  /** The titles of the assignments and quizzes by lesson. */
  titles: Readonly<Record<string, string>>;
  /** The students' names; none for an account that is gone. */
  names: Readonly<Record<string, string>>;
  /** Which of them the course has; none without either. */
  kinds: readonly GradingKind[];
  graded: Graded;
  total: number;
  /** How many wait for a grade. */
  waiting: number;
  all: boolean;
  page: number;
  pages: number;
  /** Owners and admins grade; the rest of the team reads. */
  canGrade: boolean;
  now: Date;
  timeZone: string;
}) {
  const t = useTranslations('web.grading');
  const format = useFormatter();
  const router = useRouter();
  const { kind, chosen } = graded;
  // A saved grade takes its work off the list: the focus goes to the next one, or to the text that says it is empty.
  const gradedRef = useRef(false);
  const nextRef = useRef<HTMLHeadingElement>(null);
  const emptyRef = useRef<HTMLDivElement>(null);
  const chosenId = chosen?.id;
  useEffect(() => {
    if (!gradedRef.current) return;
    gradedRef.current = false;
    (nextRef.current ?? emptyRef.current)?.focus();
  }, [chosenId]);
  const nameOf = (userId: string) => names[userId] ?? t('gone');
  const both = kinds.length > 1;
  const href = (next: Parameters<typeof gradingHref>[1]) =>
    gradingHref(course.id, { ...(both ? { kind } : {}), ...next });
  if (kinds.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <CourseHeader course={course} tab="grading" />
        <EmptyState
          icon={<ClipboardCheck />}
          title={t('nothing')}
          description={t('nothingText')}
          action={
            <Button asChild>
              <Link href={`/admin/courses/${course.id}`}>{t('toProgram')}</Link>
            </Button>
          }
        />
      </div>
    );
  }
  const title = (row: { lessonId: string }) => titles[row.lessonId] ?? '';
  const common = chosen && {
    title: t('detail', { name: nameOf(chosen.userId), quiz: title(chosen) }),
    sent: t('sentAt', {
      date: format.dateTime(chosen.sentAt, { dateStyle: 'medium', timeStyle: 'short', timeZone }),
      number: chosen.number,
    }),
    canGrade,
    titleRef: nextRef,
    onGraded: () => {
      gradedRef.current = true;
      // The list again, which chooses what is next.
      router.push(href({ all, page }));
    },
  };
  return (
    <div className="flex flex-col gap-6">
      <CourseHeader course={course} tab="grading" />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {both ? (
          <Filters
            label={t('kind')}
            items={kinds.map((each) => ({
              label: t(`kinds.${each}`),
              href: gradingHref(course.id, { kind: each }),
              current: each === kind,
            }))}
          />
        ) : null}
        <Filters
          label={t('filter')}
          items={[
            {
              label: t('filters.waiting', { count: waiting }),
              href: href({ all: false }),
              current: !all,
            },
            { label: t('filters.all'), href: href({ all: true }), current: all },
          ]}
        />
      </div>
      {total === 0 && !chosen ? (
        <div ref={emptyRef} tabIndex={-1} className="outline-none">
          <EmptyState
            icon={<ClipboardCheck />}
            title={t(all ? `empty.${kind}.all` : `empty.${kind}.waiting`)}
            description={t(all ? `empty.${kind}.allText` : `empty.${kind}.waitingText`)}
          />
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-3">
            <ul
              aria-label={t('list')}
              className="divide-y divide-border rounded-lg border border-border bg-surface"
            >
              {graded.rows.map((each) => (
                <li key={each.id}>
                  <Link
                    href={href({ all, page, attemptId: each.id })}
                    aria-current={each.id === chosen?.id ? 'true' : undefined}
                    className={cn(
                      'flex flex-col items-start gap-1 rounded-lg px-4 py-3 hover:bg-surface-muted',
                      focusRing,
                      each.id === chosen?.id && 'bg-accent text-accent-foreground hover:bg-accent',
                    )}
                  >
                    <span className="font-medium">{nameOf(each.userId)}</span>
                    <span className="text-sm">
                      {t('row', {
                        quiz: title(each),
                        time: format.relativeTime(each.sentAt, now),
                      })}
                    </span>
                    {'percent' in each ? (
                      all ? (
                        <AttemptBadge attempt={each} />
                      ) : null
                    ) : all || each.late ? (
                      <WorkBadges work={each} result={workResult(each.status, 1)} />
                    ) : null}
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
          {common && graded.kind === 'quizzes' && graded.chosen ? (
            <AttemptCard key={graded.chosen.id} attempt={graded.chosen} {...common} />
          ) : null}
          {common && graded.kind === 'assignments' && graded.chosen ? (
            <WorkCard key={graded.chosen.id} work={graded.chosen} timeZone={timeZone} {...common} />
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Links that choose what the list shows, as pills. */
function Filters({
  label,
  items,
}: {
  label: string;
  items: readonly { label: string; href: string; current: boolean }[];
}) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-2">
      {items.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            aria-current={item.current ? 'true' : undefined}
            className={cn(
              'block rounded-full border px-3 py-1.5 text-sm font-medium',
              focusRing,
              item.current
                ? 'border-primary bg-accent text-accent-foreground'
                : 'border-border bg-surface text-text-secondary hover:text-text-primary',
            )}
          >
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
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
