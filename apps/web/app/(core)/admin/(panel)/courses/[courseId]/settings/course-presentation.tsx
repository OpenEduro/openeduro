'use client';

import { COURSE_LONG_DESCRIPTION_MAX_LENGTH } from '@openeduro/courses/rules';
import { Alert, Button, useSnackbar } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { CoverField } from '../../../../cover-field';
import { RichTextEditor } from '../../../../rich-text-editor';
import { saveCourseLongDescriptionAction } from './presentation-actions';

/**
 * "Prezentacja" of a course (ADR 0035): the cover the products list and the storefront show, and the long description
 * with formatting; the cover saves at once, the description with its own button.
 */
export function CoursePresentation({
  courseId,
  mediaBase,
  coverFileId,
  longDescription,
}: {
  courseId: string;
  mediaBase: string;
  coverFileId: string | null;
  longDescription: string;
}) {
  const t = useTranslations('web.courses.presentation');
  const snackbar = useSnackbar();
  const labelId = useId();
  const hintId = useId();
  const [html, setHtml] = useState(longDescription);
  const [saved, setSaved] = useState(longDescription);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const tooLong = html.length > COURSE_LONG_DESCRIPTION_MAX_LENGTH;

  async function save() {
    if (pending || tooLong) return;
    setPending(true);
    const result = await saveCourseLongDescriptionAction(courseId, html).catch(() => null);
    setPending(false);
    if (result?.ok) {
      setSaved(html);
      setProblem(null);
      snackbar.show(t('saved'));
      return;
    }
    setProblem(t(result?.ok === false ? result.notice : 'unexpected'));
  }

  return (
    <section
      aria-labelledby={`${labelId}-section`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5"
    >
      <h2 id={`${labelId}-section`} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <CoverField
        item={{ kind: 'course', id: courseId }}
        mediaBase={mediaBase}
        initial={coverFileId}
      />
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span id={labelId} className="text-sm font-medium">
            {t('longDescription')}
          </span>
          <span className="font-mono text-xs text-text-secondary tabular-nums">
            {html.length}/{COURSE_LONG_DESCRIPTION_MAX_LENGTH}
          </span>
        </div>
        <RichTextEditor
          value={longDescription}
          onChange={setHtml}
          labelId={labelId}
          describedBy={hintId}
          invalid={tooLong}
        />
        <p
          id={hintId}
          className={tooLong ? 'text-sm text-danger-foreground' : 'text-sm text-text-secondary'}
        >
          {tooLong ? t('tooLong') : t('longDescriptionHint')}
        </p>
      </div>
      {problem ? <Alert tone="error">{problem}</Alert> : null}
      <div>
        <Button
          aria-disabled={pending || tooLong || html === saved || undefined}
          onClick={() => void save()}
        >
          {t('save')}
        </Button>
      </div>
    </section>
  );
}
