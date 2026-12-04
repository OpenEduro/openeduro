'use client';

import type { CourseDetail } from '@openeduro/courses';
import { Alert, Breadcrumbs, Button, cn, Link, useSnackbar } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { courseBadge, type CourseNotice } from '../../../../../../lib/course-forms';
import { setCoursePublishedAction } from '../actions';

export type CourseTab = 'program' | 'students' | 'settings';

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The top of mockup `CourseEditor` on each tab: back arrow and breadcrumbs, the title, the status with the counts,
 * "Opublikuj" / "Cofnij publikację" and the tabs (one level: Program, Kursanci (PLAN 2.3a) and Ustawienia).
 */
export function CourseHeader({
  course,
  tab,
  actions,
}: {
  course: CourseDetail;
  tab: CourseTab;
  actions?: ReactNode;
}) {
  const t = useTranslations('web.courses');
  const snackbar = useSnackbar();
  const [notice, setNotice] = useState<CourseNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const published = course.status === 'published';
  const lessons = course.modules.reduce((sum, module) => sum + module.lessons.length, 0);
  const tabs = [
    { id: 'program', href: `/admin/courses/${course.id}` },
    { id: 'students', href: `/admin/courses/${course.id}/students` },
    { id: 'settings', href: `/admin/courses/${course.id}/settings` },
  ] as const;

  async function togglePublished() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await setCoursePublishedAction(course.id, !published).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t(published ? 'header.unpublished' : 'header.published'));
      return;
    }
    setNotice(result?.failure.kind === 'notice' ? result.failure.notice : 'unexpected');
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <Breadcrumbs
            label={t('breadcrumbs')}
            backLabel={t('backToList')}
            items={[{ label: t('title'), href: '/admin/courses' }]}
          />
          <h1 className="text-2xl font-semibold text-pretty">{course.title}</h1>
          <p className="text-text-secondary">
            {t('header.subtitle', {
              status: t(`header.status.${courseBadge(course.status, course.visibility)}`),
              modules: t('header.modules', { count: course.modules.length }),
              lessons: t('header.lessons', { count: lessons }),
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <Button
            variant={published ? 'outline' : 'primary'}
            onClick={togglePublished}
            aria-busy={pending || undefined}
          >
            {t(published ? 'header.unpublish' : 'header.publish')}
          </Button>
        </div>
      </div>
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <nav aria-label={t('header.tabs')}>
        <ul className="flex gap-1 border-b border-border">
          {tabs.map((item) => (
            <li key={item.id}>
              <Link
                href={item.href}
                aria-current={item.id === tab ? 'page' : undefined}
                className={cn(
                  '-mb-px block rounded-t-md border-b-2 px-4 py-2 text-sm font-medium',
                  focusRing,
                  item.id === tab
                    ? 'border-primary text-primary'
                    : 'border-transparent text-text-secondary hover:text-text-primary',
                )}
              >
                {t(`header.${item.id}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
