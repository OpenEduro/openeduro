import { Breadcrumbs, cn, Link, type Crumb } from '@openeduro/ui';
import { Check, Circle, Eye, Lock, Play } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { courseCertificatePath } from '../../../lib/certificate-forms';
import { coursePagePath, type LessonMark } from '../../../lib/learning-view';

// Pieces shared by the student area's course and lesson pages (PLAN 2.3b; mockups StudentCourse, Lesson).

export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** "Podgląd": the platform's owner or admin sees the course as students do; nothing they do there is recorded. */
export async function PreviewBanner() {
  const t = await getTranslations('web.learn');
  return (
    <p className="flex items-start gap-2 rounded-xl border border-border bg-surface-muted px-4 py-3 text-sm text-text-primary">
      <Eye className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {t('preview')}
    </p>
  );
}

/** The back arrow and breadcrumbs above a page's title (CLAUDE.md, UI rules), then the title itself. */
export async function PageHeading({
  backLabel,
  crumbs,
  title,
}: {
  backLabel: string;
  crumbs: readonly Crumb[];
  title?: ReactNode;
}) {
  const t = await getTranslations('web.learn');
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Breadcrumbs label={t('breadcrumbs')} backLabel={backLabel} items={crumbs} />
      {title ? <h1 className="text-2xl leading-tight font-semibold text-pretty">{title}</h1> : null}
    </div>
  );
}

/** "Program" and "Certyfikat" of a course that gives certificates (mockup StudentCourse). */
export async function CourseTabs({ slug, tab }: { slug: string; tab: 'program' | 'certificate' }) {
  const t = await getTranslations('web.learn.course.tabs');
  const tabs = [
    { id: 'program', href: coursePagePath(slug) },
    { id: 'certificate', href: courseCertificatePath(slug) },
  ] as const;
  return (
    <nav aria-label={t('label')}>
      <ul className="flex gap-1 border-b border-border">
        {tabs.map(({ id, href }) => (
          <li key={id}>
            <Link
              href={href}
              aria-current={id === tab ? 'page' : undefined}
              className={cn(
                '-mb-px block rounded-t-md border-b-2 px-4 py-2 text-sm font-medium',
                focusRing,
                id === tab
                  ? 'border-primary text-primary'
                  : 'border-transparent text-text-secondary hover:text-text-primary',
              )}
            >
              {t(id)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A lesson the student cannot open (mockup Lesson, its "drip" and "brak" variants; the prerequisite): what keeps it
 * closed and the way back. Its title is the page's heading when it replaces the lesson.
 */
export function LockCard({
  title,
  text,
  href,
  cta,
  headingLevel = 1,
}: {
  title: string;
  text: string;
  href?: string;
  cta?: string;
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface px-6 py-8 text-center">
      <Lock className="size-6 text-text-secondary" aria-hidden="true" />
      <Heading className="text-lg font-semibold text-balance">{title}</Heading>
      <p className="text-text-secondary">{text}</p>
      {href && cta ? (
        <Link
          href={href}
          className={cn(
            'mt-1 rounded-sm font-medium text-primary underline underline-offset-4 hover:text-primary-hover',
            focusRing,
          )}
        >
          {cta}
        </Link>
      ) : null}
    </div>
  );
}

const MARK_ICONS = { completed: Check, 'in-progress': Play, todo: Circle, locked: Lock } as const;

const MARK_COLOURS: Record<LessonMark, string> = {
  completed: 'text-success-foreground',
  'in-progress': 'text-primary',
  todo: 'text-text-secondary',
  locked: 'text-text-secondary',
};

/** A lesson's mark in the program: ✓, ▶, ○ or a lock, named for screen readers when `label` is given. */
export function LessonMarkIcon({
  mark,
  label,
  className,
}: {
  mark: LessonMark;
  label?: string;
  className?: string;
}) {
  const Icon = MARK_ICONS[mark];
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full border border-border',
        MARK_COLOURS[mark],
        className,
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}
