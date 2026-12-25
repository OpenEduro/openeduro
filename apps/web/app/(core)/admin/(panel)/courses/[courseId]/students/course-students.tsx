'use client';

import type { CourseDetail } from '@openeduro/courses';
import type { StudentStatus } from '@openeduro/enrolments/rules';
import { Badge, Button, cn, EmptyState, Input, Link, type BadgeProps } from '@openeduro/ui';
import { ChevronLeft, ChevronRight, Search, Users } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
} from 'react';
import { pageCount, searchTerm } from '../../../../../../../lib/course-forms';
import {
  accessLabel,
  activityLabel,
  pageButtons,
  pageRange,
  STUDENT_FILTERS,
  STUDENTS_PAGE_SIZE,
} from '../../../../../../../lib/student-forms';
import { CourseHeader } from '../course-header';
import { AddStudentDialog } from './add-student-dialog';

/** A row of the list: the enrolment with the person's name and email, dates as ISO strings. */
export interface StudentRow {
  id: string;
  /** The student's page; null where the reader may not open it or there is none. */
  href: string | null;
  name: string;
  email: string;
  progress: number;
  status: StudentStatus;
  accessUntil: string | null;
  lastActivityAt: string | null;
}

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** The mockup's badges: "Ukończył" ok, "W trakcie" info, "Nieaktywny 30 dni" warn, "Nie rozpoczął" neutral. */
const BADGES: Record<StudentStatus, NonNullable<BadgeProps['variant']>> = {
  'not-started': 'neutral',
  'in-progress': 'info',
  completed: 'success',
  inactive: 'warning',
  expired: 'danger',
};

/**
 * Mockup `CourseStudents`: the course header with "Eksport CSV" and "+ Dodaj kursanta", then the list. Search, the
 * status chip and the page live in the address (`?q=…&status=…&page=…`) and the server answers; while it does, the
 * table is marked busy.
 */
export function CourseStudents({
  course,
  rows,
  total,
  courseTotal,
  page,
  query,
  status,
  now,
  timeZone,
  today,
}: {
  course: CourseDetail;
  rows: readonly StudentRow[];
  /** Students found by the search and the chip. */
  total: number;
  /** All the course's students; none shows the empty state. */
  courseTotal: number;
  page: number;
  query: string;
  status: StudentStatus | null;
  /** When the server read the list: "dziś" and "wczoraj" are counted from it. */
  now: string;
  timeZone: string;
  today: string;
}) {
  const t = useTranslations('web.students');
  const router = useRouter();
  const pathname = usePathname();
  const [input, setInput] = useState(query);
  const [adding, setAdding] = useState(false);
  // The dialog has no trigger of its own, so it hands the focus back itself: to the button that opened it, or after an
  // addition to the header's "+ Dodaj kursanta" (the empty state's button is gone by then).
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const addedRef = useRef(false);
  const [pending, startTransition] = useTransition();
  const sent = useRef(query);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (query === sent.current) return;
    sent.current = query;
    setInput(query);
  }, [query]);

  const show = useCallback(
    (next: { query: string; status: StudentStatus | null; page: number }) => {
      sent.current = next.query;
      const params = new URLSearchParams();
      if (next.query) params.set('q', next.query);
      if (next.status) params.set('status', next.status);
      if (next.page > 1) params.set('page', String(next.page));
      const search = params.toString();
      startTransition(() => {
        router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
      });
    },
    [router, pathname],
  );

  useEffect(() => {
    const term = searchTerm(input);
    if (term === sent.current) return;
    const timer = setTimeout(() => show({ query: term, status, page: 1 }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show, status]);

  function clearSearch() {
    setInput('');
    show({ query: '', status, page: 1 });
    searchRef.current?.focus();
  }

  const add = (label: string, ref?: RefObject<HTMLButtonElement | null>) => (
    <Button
      ref={ref}
      onClick={(event) => {
        openerRef.current = event.currentTarget;
        addedRef.current = false;
        setAdding(true);
      }}
    >
      {label}
    </Button>
  );
  const pages = pageCount(total, STUDENTS_PAGE_SIZE);
  const range = pageRange(page, total);
  // A chip or a page clicked while the search waits for its pause takes what is typed, in one navigation.
  const typed = searchTerm(input);
  return (
    <div className="flex flex-col gap-6">
      <CourseHeader
        course={course}
        tab="students"
        actions={
          <>
            <Button asChild variant="outline">
              <a href={`/admin/courses/${course.id}/students/export`} download>
                {t('export')}
              </a>
            </Button>
            {add(t('add'), addButtonRef)}
          </>
        }
      />
      <AddStudentDialog
        // A new form each time it opens.
        key={adding ? 'open' : 'closed'}
        courseId={course.id}
        today={today}
        open={adding}
        onOpenChange={setAdding}
        onAdded={() => {
          addedRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const opener = openerRef.current;
          (!addedRef.current && opener?.isConnected ? opener : addButtonRef.current)?.focus();
        }}
      />
      {courseTotal === 0 ? (
        <EmptyState
          icon={<Users />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={add(t('emptyAction'))}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div role="search" className="relative min-w-60 flex-[0_1_22.5rem]">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <label htmlFor={searchId} className="sr-only">
                {t('search')}
              </label>
              <Input
                ref={searchRef}
                id={searchId}
                type="search"
                placeholder={t('search')}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                className="pl-9"
              />
            </div>
            <div role="group" aria-label={t('filters.label')} className="flex flex-wrap gap-2">
              <Chip
                pressed={status === null}
                onClick={() => show({ query: typed, status: null, page: 1 })}
              >
                {t('filters.all', { count: courseTotal })}
              </Chip>
              {STUDENT_FILTERS.map((filter) => (
                <Chip
                  key={filter}
                  pressed={status === filter}
                  onClick={() => show({ query: typed, status: filter, page: 1 })}
                >
                  {t(`filters.${filter}`)}
                </Chip>
              ))}
            </div>
          </div>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong p-8 text-center">
              {query ? (
                <>
                  <strong className="font-semibold">{t('noResults', { query })}</strong>
                  <span className="text-text-secondary">{t('noResultsHint')}</span>
                  <Button variant="outline" size="sm" onClick={clearSearch}>
                    {t('clearSearch')}
                  </Button>
                </>
              ) : (
                <>
                  <strong className="font-semibold">{t('noStatus')}</strong>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => show({ query: typed, status: null, page: 1 })}
                  >
                    {t('showAll')}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <StudentTable
              courseTitle={course.title}
              rows={rows}
              busy={pending}
              now={now}
              timeZone={timeZone}
            />
          )}
          <p role="status" className="sr-only">
            {pending
              ? t('loading')
              : rows.length === 0
                ? query
                  ? t('noResults', { query })
                  : t('noStatus')
                : t('pagination.range', range)}
          </p>
          {rows.length > 0 ? (
            <nav
              aria-label={t('pagination.label')}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <span className="text-text-secondary">{t('pagination.range', range)}</span>
              {pages > 1 ? (
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={t('pagination.previous')}
                    // Not `disabled`: a button that is disabled while it has the focus drops it.
                    aria-disabled={page <= 1 || undefined}
                    onClick={() => {
                      if (page > 1) show({ query: typed, status, page: page - 1 });
                    }}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </Button>
                  {pageButtons(page, pages).map((each, index) =>
                    each === 'gap' ? (
                      <span key={`gap-${index}`} aria-hidden="true" className="self-center px-1">
                        …
                      </span>
                    ) : (
                      <Button
                        key={each}
                        variant="outline"
                        aria-label={t('pagination.page', { page: each })}
                        aria-current={each === page ? 'page' : undefined}
                        onClick={() => show({ query: typed, status, page: each })}
                        className={cn(
                          'min-w-9 px-2 tabular-nums',
                          each === page && 'border border-primary bg-accent text-accent-foreground',
                        )}
                      >
                        {each}
                      </Button>
                    ),
                  )}
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={t('pagination.next')}
                    aria-disabled={page >= pages || undefined}
                    onClick={() => {
                      if (page < pages) show({ query: typed, status, page: page + 1 });
                    }}
                  >
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </div>
              ) : null}
            </nav>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** A status chip of the mockup: a toggle button, pressed for the status shown. */
function Chip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center rounded-full border px-3 text-sm whitespace-nowrap',
        focusRing,
        pressed
          ? 'border-primary bg-accent text-accent-foreground'
          : 'border-control-border bg-surface text-text-primary hover:bg-surface-muted',
      )}
    >
      {children}
    </button>
  );
}

function StudentTable({
  courseTitle,
  rows,
  busy,
  now,
  timeZone,
}: {
  courseTitle: string;
  rows: readonly StudentRow[];
  busy: boolean;
  now: string;
  timeZone: string;
}) {
  const t = useTranslations('web.students');
  const format = useFormatter();
  const at = new Date(now);
  const fullDate = (date: Date) =>
    format.dateTime(date, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone });
  const shortDate = (date: Date) =>
    format.dateTime(date, { day: '2-digit', month: '2-digit', timeZone });

  function access(row: StudentRow): string {
    const label = accessLabel(row.accessUntil ? new Date(row.accessUntil) : null, at);
    if (label.kind === 'lifetime') return t('access.lifetime');
    if (label.kind === 'until') return t('access.until', { date: fullDate(label.at) });
    return t('access.expired', { date: shortDate(label.at) });
  }

  function activity(row: StudentRow) {
    const label = activityLabel(
      row.lastActivityAt ? new Date(row.lastActivityAt) : null,
      at,
      timeZone,
    );
    if (label.kind === 'none') {
      return (
        <>
          <span aria-hidden="true">{t('activity.none')}</span>
          <span className="sr-only">{t('activity.noneLabel')}</span>
        </>
      );
    }
    if (label.kind === 'today' || label.kind === 'yesterday') return t(`activity.${label.kind}`);
    return label.thisYear ? shortDate(label.at) : fullDate(label.at);
  }

  const cell = 'px-3 py-3 text-left';
  const head = 'px-3 py-2.5 text-left font-medium';
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table
        aria-busy={busy || undefined}
        className={cn('w-full border-collapse text-sm', busy && 'opacity-60')}
      >
        <caption className="sr-only">{t('table', { course: courseTitle })}</caption>
        <thead>
          <tr className="bg-background text-text-secondary">
            <th scope="col" className={head}>
              {t('columns.student')}
            </th>
            <th scope="col" className={head}>
              {t('columns.email')}
            </th>
            <th scope="col" className={cn(head, 'text-right')}>
              {t('columns.progress')}
            </th>
            <th scope="col" className={head}>
              {t('columns.status')}
            </th>
            <th scope="col" className={head}>
              {t('columns.access')}
            </th>
            <th scope="col" className={head}>
              {t('columns.lastActivity')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border bg-surface">
              <th scope="row" className={cn(cell, 'font-medium')}>
                {row.href ? (
                  <Link href={row.href} className={cn('text-primary hover:underline', focusRing)}>
                    {row.name}
                  </Link>
                ) : (
                  row.name
                )}
              </th>
              <td className={cn(cell, 'text-text-secondary')}>{row.email}</td>
              <td className={cn(cell, 'text-right font-mono tabular-nums')}>
                {t('progress', { value: row.progress })}
              </td>
              <td className={cell}>
                <Badge variant={BADGES[row.status]}>{t(`status.${row.status}`)}</Badge>
              </td>
              <td className={cn(cell, 'whitespace-nowrap')}>{access(row)}</td>
              <td className={cn(cell, 'whitespace-nowrap')}>{activity(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
