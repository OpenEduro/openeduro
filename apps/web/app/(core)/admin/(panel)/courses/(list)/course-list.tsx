'use client';

import type { CourseSummary } from '@openeduro/courses';
import { Alert, Button, DataList, EmptyState, Link } from '@openeduro/ui';
import { BookOpen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { pageCount, searchTerm } from '../../../../../../lib/course-forms';
import { CourseStatusBadge } from '../course-badge';

/** The pause after typing before the list is searched on the server. */
const SEARCH_DELAY_MS = 300;

const NEW_COURSE_PATH = '/admin/courses/new';

/**
 * The list of mockup `CourseList`: search and pages live in the address (`?q=…&page=…`) and the server answers;
 * while it does, the list shows its loading rows.
 */
export function CourseList({
  courses,
  total,
  courseCount,
  page,
  query,
  limit,
}: {
  courses: readonly CourseSummary[];
  /** Courses found by the search. */
  total: number;
  /** All the platform's courses; none shows the empty state. */
  courseCount: number;
  page: number;
  query: string;
  limit: { used: number; limit: number } | null;
}) {
  const t = useTranslations('web.courses');
  const router = useRouter();
  const pathname = usePathname();
  const [input, setInput] = useState(query);
  const [pending, startTransition] = useTransition();
  const sent = useRef(query);
  const listRef = useRef<HTMLDivElement>(null);

  // Back and forward change the address, not the field: follow them, but never undo what is being typed.
  useEffect(() => {
    if (query === sent.current) return;
    sent.current = query;
    setInput(query);
  }, [query]);

  const show = useCallback(
    (term: string, nextPage: number) => {
      sent.current = term;
      const params = new URLSearchParams();
      if (term) params.set('q', term);
      if (nextPage > 1) params.set('page', String(nextPage));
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
    const timer = setTimeout(() => show(term, 1), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, show]);

  function clearSearch() {
    setInput('');
    show('', 1);
    listRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
  }

  // At a hosted edition's limit the create buttons are real, disabled buttons, not links.
  const create = (label: string) =>
    limit ? (
      <Button disabled>{label}</Button>
    ) : (
      <Button asChild>
        <Link href={NEW_COURSE_PATH}>{label}</Link>
      </Button>
    );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {create(t('newCourse'))}
      </div>
      <div ref={listRef}>
        <DataList
          labels={{
            search: t('list.search'),
            previous: t('list.previous'),
            next: t('list.next'),
            page: (current, pages) => t('list.page', { current, total: pages }),
            loading: t('list.loading'),
            noResults: t('list.noResults', { query }),
            retry: t('list.retry'),
          }}
          state={pending ? 'loading' : 'ready'}
          query={input}
          onQueryChange={setInput}
          page={page}
          pageCount={pageCount(total)}
          onPageChange={(next) => show(query, next)}
          items={courses}
          getKey={(course) => course.id}
          renderItem={(course) => <CourseRow course={course} />}
          totalCount={courseCount}
          empty={
            <EmptyState
              icon={<BookOpen />}
              title={t('list.empty')}
              description={t('list.emptyDescription')}
              action={create(t('list.create'))}
            />
          }
          noResults={
            <div className="flex flex-col items-center gap-2">
              <strong className="text-text-primary">{t('list.noResults', { query })}</strong>
              <span>{t('list.noResultsHint')}</span>
              <Button variant="outline" size="sm" onClick={clearSearch}>
                {t('list.clearSearch')}
              </Button>
            </div>
          }
          notice={
            limit ? (
              <Alert tone="info">
                <strong>{t('list.limit')}</strong> {t('list.limitDescription', limit)}
              </Alert>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

function CourseRow({ course }: { course: CourseSummary }) {
  const t = useTranslations('web.courses');
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Link
        href={`/admin/courses/${course.id}`}
        className="min-w-0 flex-1 rounded-sm font-medium text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {course.title}
      </Link>
      <CourseStatusBadge status={course.status} visibility={course.visibility} />
      <span className="w-24 text-right text-sm text-text-secondary tabular-nums">
        {t('list.lessons', { count: course.lessonCount })}
      </span>
    </div>
  );
}
