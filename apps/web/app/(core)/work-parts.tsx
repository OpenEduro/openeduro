'use client';

import { cn } from '@openeduro/ui';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, type ReactNode } from 'react';
import type { AssignmentFieldError, SentWorkView, WorkFileView } from '../../lib/assignment-forms';
import { linkButton, useBytes, useFreshSource } from './admin/media-ui';

// Work for an assignment (ADR 0056), as its student and its creator see it. Messages live under `web.assignment`.

/** The text of a field's error: the assignment's own, or one shared with the course screens. */
export function useAssignmentErrorText(): (
  error: AssignmentFieldError | undefined,
) => string | undefined {
  const t = useTranslations('web.assignment.errors');
  const tShared = useTranslations('web.courses.errors');
  return useCallback(
    (error: AssignmentFieldError | undefined) => {
      if (!error) return undefined;
      if (error.own === undefined) return tShared(error.key, error.values);
      return t(error.own, 'values' in error ? error.values : undefined);
    },
    [t, tShared],
  );
}

/** A file of the work: a recording plays and a picture shows in place, and each can be downloaded. */
export function WorkFileBox({ file, children }: { file: WorkFileView; children?: ReactNode }) {
  const t = useTranslations('web.assignment');
  const bytes = useBytes();
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <WorkMedia key={file.id} file={file} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href={file.url}
          download={file.name}
          className={cn('inline-flex min-w-0 items-center gap-2 break-all', linkButton)}
        >
          <Download aria-hidden="true" className="size-4 shrink-0" />
          {t('download', { name: file.name, size: bytes(file.size) })}
        </a>
        {children}
      </div>
    </div>
  );
}

function WorkMedia({ file }: { file: WorkFileView }) {
  const t = useTranslations('web.assignment');
  const { src, onError } = useFreshSource(file.url);
  const label = t('fileLabel', { name: file.name });
  if (file.media === 'video') {
    return (
      // A student's own recording has no captions.
      <video
        controls
        playsInline
        preload="metadata"
        aria-label={label}
        src={src}
        onError={onError}
        className="max-h-[60vh] w-full rounded-md bg-black"
      />
    );
  }
  if (file.media === 'audio') {
    return (
      <audio
        controls
        preload="metadata"
        aria-label={label}
        src={src}
        onError={onError}
        className="w-full"
      />
    );
  }
  if (file.media === 'image') {
    return (
      // A signed link of a private file: nothing for the image optimizer.
      <img
        src={src}
        alt={label}
        onError={onError}
        className="max-h-[60vh] w-full rounded-md object-contain"
      />
    );
  }
  return null;
}

/** What was handed in: the file, the text and the message to the author. */
export function WorkContent({ work }: { work: Pick<SentWorkView, 'file' | 'text' | 'message'> }) {
  const t = useTranslations('web.assignment');
  return (
    <>
      {work.file ? <WorkFileBox file={work.file} /> : null}
      {work.text ? <WorkText title={t('text')}>{work.text}</WorkText> : null}
      {work.message ? <WorkText title={t('message')}>{work.message}</WorkText> : null}
    </>
  );
}

/** Words somebody wrote, as they wrote them, under their name. */
export function WorkText({ title, children }: { title: string; children: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium text-text-secondary">{title}</span>
      <p className="break-words whitespace-pre-line">{children}</p>
    </div>
  );
}
