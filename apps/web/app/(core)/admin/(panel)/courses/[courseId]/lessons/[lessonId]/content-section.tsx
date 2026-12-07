'use client';

import type { LessonKind } from '@openeduro/courses/rules';
import { Button, Card, CardContent, CardHeader, CardTitle, Link } from '@openeduro/ui';
import { FileText } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useId } from 'react';
import { lessonContentPath } from '../../../../../../../../lib/course-forms';

/** What the lesson editor knows of the lesson's content: whether it has blocks, and when it was saved last. */
export interface LessonContentState {
  filled: boolean;
  savedAt: string | null;
}

/**
 * "Treść" of mockup LessonEditor (PLAN 2.3c, ADR 0031): the content's state and "Edytuj treść", which opens the page
 * builder's lesson variant as a full-screen editor. A text lesson needs content before its course is published.
 */
export function ContentSection({
  courseId,
  lessonId,
  kind,
  content,
}: {
  courseId: string;
  lessonId: string;
  /** The kind chosen in the form, saved or not. */
  kind: LessonKind;
  content: LessonContentState;
}) {
  const t = useTranslations('web.courses.lesson.content');
  const format = useFormatter();
  const ids = useId();
  // In the time zone the app formats every time in (i18n/request.ts), so the server and the browser agree.
  const state =
    content.filled && content.savedAt
      ? t('saved', {
          date: format.dateTime(new Date(content.savedAt), {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })
      : t('empty');
  const describedBy = [`${ids}-state`, kind === 'text' ? `${ids}-required` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <Card aria-labelledby={`${ids}-title`}>
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <FileText aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-text-secondary" />
          <div className="flex min-w-0 flex-col gap-1">
            <p id={`${ids}-state`} className="text-sm font-medium">
              {state}
            </p>
            <p className="text-sm text-text-secondary">{t('description')}</p>
            {kind === 'text' ? (
              <p
                id={`${ids}-required`}
                className={
                  content.filled ? 'text-sm text-text-secondary' : 'text-sm text-warning-foreground'
                }
              >
                {t('required')}
              </p>
            ) : null}
          </div>
        </div>
        <Button variant="outline" asChild className="self-start sm:self-center">
          <Link href={lessonContentPath(courseId, lessonId)} aria-describedby={describedBy}>
            {t('edit')}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
