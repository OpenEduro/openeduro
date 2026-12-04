'use client';

import { LESSON_FILES_MAX } from '@openeduro/courses/rules';
import { FILE_RULES } from '@openeduro/files/rules';
import { cn, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import {
  fileProblem,
  transferEnd,
  typeList,
  type StoredFileView,
} from '../../../../../../../../lib/media-forms';
import { sendFile } from '../../../../../../../../lib/upload';
import {
  linkButton,
  RefusalRow,
  UploadProgress,
  UploadStatus,
  useBytes,
  useFocusRescue,
  useLeaveWarning,
  useRefusalText,
  useTransfer,
  type UploadRefusal,
} from '../../../../../media-ui';
import {
  abortUploadAction,
  completeLessonFileAction,
  removeLessonFileAction,
  startLessonFileAction,
} from './media-actions';

const RULE = FILE_RULES.attachment;
const TYPES = typeList(Object.keys(RULE.types));

/** A file the section refused or the server did not take, shown until its row is dismissed. */
interface RefusedFile {
  key: string;
  name: string;
  refusal: UploadRefusal;
}

/**
 * Mockup `LessonEditor`, "Materiały do pobrania": the lesson's files with signed download links, "+ Dodaj plik" for
 * several at once, and a row for each file that is refused (its type or size is checked first, the server checks
 * again).
 */
export function FilesSection({
  lessonId,
  files,
  onBusyChange,
}: {
  lessonId: string;
  files: readonly StoredFileView[];
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations('web.courses.lesson.files');
  const ids = useId();
  const bytes = useBytes();
  const refusalText = useRefusalText();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focus = useFocusRescue<HTMLElement>(() => headingRef.current);
  const { transfer, begin, end, cancel, announcement } = useTransfer(onBusyChange);
  const [refused, setRefused] = useState<readonly RefusedFile[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const counter = useRef(0);
  useLeaveWarning(transfer !== null);
  const full = files.length >= LESSON_FILES_MAX;

  function refuse(name: string, refusal: UploadRefusal) {
    counter.current += 1;
    const key = `${counter.current}`;
    setRefused((current) => [...current, { key, name, refusal }]);
  }

  async function sendAll(picked: readonly File[]) {
    let room = LESSON_FILES_MAX - files.length;
    for (const file of picked) {
      const problem = fileProblem('attachment', file);
      if (problem) {
        refuse(file.name, { kind: 'problem', problem });
        continue;
      }
      if (room <= 0) {
        refuse(file.name, { kind: 'notice', notice: 'tooManyFiles' });
        continue;
      }
      const { onProgress, signal } = begin(file);
      const result = await sendFile(file, {
        start: () =>
          startLessonFileAction(lessonId, 'attachment', { name: file.name, size: file.size }),
        complete: (fileId) => completeLessonFileAction(lessonId, 'attachment', fileId),
        abort: abortUploadAction,
        onProgress,
        signal,
      });
      end(transferEnd(result));
      if (result.ok) room -= 1;
      // A cancelled file stops the ones after it too.
      else if (result.notice === 'cancelled') return;
      else refuse(file.name, { kind: 'notice', notice: result.notice });
    }
  }

  async function remove(file: StoredFileView) {
    if (removing) return;
    setRemoving(file.id);
    const result = await removeLessonFileAction(lessonId, file.id).catch(() => null);
    setRemoving(null);
    if (!result?.ok) {
      refuse(file.name, { kind: 'notice', notice: result?.notice ?? 'unexpected' });
    }
  }

  return (
    <Card aria-labelledby={`${ids}-title`} {...focus}>
      <CardHeader>
        <CardTitle
          id={`${ids}-title`}
          ref={headingRef}
          tabIndex={-1}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('title')}
        </CardTitle>
        <p className="text-sm text-text-secondary">
          {t('rules', { types: TYPES, max: bytes(RULE.maxBytes), count: LESSON_FILES_MAX })}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <input
          ref={inputRef}
          type="file"
          hidden
          multiple
          accept={Object.keys(RULE.types)
            .map((extension) => `.${extension}`)
            .join(',')}
          onChange={(event) => {
            const picked = [...(event.target.files ?? [])];
            event.target.value = '';
            void sendAll(picked);
          }}
        />
        {files.length > 0 ? (
          <ul aria-label={t('list')} className="flex flex-col gap-2">
            {files.map((file) => (
              <li
                key={file.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5"
              >
                <a
                  href={file.url}
                  download={file.name}
                  className={`min-w-0 break-all ${linkButton}`}
                >
                  {t('file', { name: file.name, size: bytes(file.size) })}
                </a>
                <button
                  type="button"
                  onClick={() => void remove(file)}
                  aria-label={t('removeFile', { name: file.name })}
                  aria-busy={removing === file.id || undefined}
                  className={linkButton}
                >
                  {t('remove')}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {refused.map((row) => (
          <RefusalRow
            key={row.key}
            action={
              <button
                type="button"
                onClick={() => setRefused((current) => current.filter((item) => item !== row))}
                aria-label={t('dismiss', { name: row.name })}
                className={cn(linkButton, 'text-danger-foreground')}
              >
                {t('remove')}
              </button>
            }
          >
            {row.refusal.kind === 'problem' ? (
              refusalText(row.refusal, { name: row.name, types: TYPES, maxBytes: RULE.maxBytes })
            ) : (
              <>
                <strong className="font-semibold">{row.name}</strong>
                {' — '}
                {refusalText(row.refusal, {
                  name: row.name,
                  types: TYPES,
                  maxBytes: RULE.maxBytes,
                })}
              </>
            )}
          </RefusalRow>
        ))}
        <UploadStatus text={announcement} />
        {transfer ? (
          <div className="rounded-lg border border-border px-3 py-2.5">
            <UploadProgress transfer={transfer} onCancel={cancel} />
          </div>
        ) : null}
        {full ? (
          <p className="text-sm text-text-secondary">{t('full', { max: LESSON_FILES_MAX })}</p>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (!transfer) inputRef.current?.click();
            }}
            aria-disabled={transfer !== null || undefined}
            className={`self-start ${linkButton} aria-disabled:opacity-50`}
          >
            {t('add')}
          </button>
        )}
      </CardContent>
    </Card>
  );
}
