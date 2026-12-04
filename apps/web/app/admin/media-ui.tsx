'use client';

import { LESSON_FILES_MAX } from '@openeduro/courses/rules';
import { cn, Progress } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { startTransition, useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatBytes, type FileProblem, type MediaNotice } from '../../lib/media-forms';

// Pieces shared by the panel's uploads (PLAN 2.2): the lesson editor's video, audio and files, and the onboarding
// logo. Messages live under `web.media`.

/** A text link drawn as a button: an action inside a sentence or a row (mockup LessonEditor). */
export const linkButton =
  'rounded-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50';

/** While a file is on its way, leaving the page asks first (the browser's own question). */
export function useLeaveWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers ask only when a value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}

/** Sizes in the user's language: "1,2 MB". */
export function useBytes(): (bytes: number) => string {
  const locale = useLocale();
  return useCallback((bytes: number) => formatBytes(bytes, locale), [locale]);
}

/** Progress of a file on its way: a counter updated by the transfer, cleared when it ends. */
export interface Transfer {
  name: string;
  sent: number;
  total: number;
}

export function useTransfer() {
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const begin = useCallback((file: File) => {
    setTransfer({ name: file.name, sent: 0, total: file.size });
    return (sent: number) => setTransfer((current) => current && { ...current, sent });
  }, []);
  // In a transition: it then lands with the page refreshed by the server action, so the old state never flashes.
  const end = useCallback(() => startTransition(() => setTransfer(null)), []);
  return { transfer, begin, end };
}

/** A file on its way (mockup LessonEditor: "lekcja.mp4 · wysyłanie 46%", "1,9 GB z 4,1 GB"). */
export function UploadProgress({ transfer, hint }: { transfer: Transfer; hint?: ReactNode }) {
  const t = useTranslations('web.media');
  const bytes = useBytes();
  const percent =
    transfer.total > 0 ? Math.min(100, Math.floor((transfer.sent / transfer.total) * 100)) : 0;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <span className="truncate font-medium">
        {t('uploading', { name: transfer.name, percent })}
      </span>
      <Progress aria-label={t('progress')} value={percent} />
      <span className="text-sm text-text-secondary">
        {t('sent', { sent: bytes(transfer.sent), total: bytes(transfer.total) })}
        {hint ? <> · {hint}</> : null}
      </span>
    </div>
  );
}

/** What an upload is refused for: a check before sending it, or the server's notice. */
export type UploadRefusal =
  { kind: 'problem'; problem: FileProblem } | { kind: 'notice'; notice: MediaNotice };

/** The text of a refusal; a problem names the file and what is allowed (mockup LessonEditor's row error). */
export function useRefusalText(): (
  refusal: UploadRefusal,
  file: { name: string; types: string; maxBytes: number },
) => ReactNode {
  const t = useTranslations('web.media');
  const bytes = useBytes();
  return useCallback(
    (refusal, { name, types, maxBytes }) =>
      refusal.kind === 'problem'
        ? t.rich(`problems.${refusal.problem}`, {
            name,
            types,
            max: bytes(maxBytes),
            file: (chunks) => <strong className="font-semibold">{chunks}</strong>,
          })
        : t(`notices.${refusal.notice}`, { max: LESSON_FILES_MAX }),
    [t, bytes],
  );
}

/** A refusal shown where the upload was (mockup LessonEditor: the red row). */
export function RefusalRow({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start justify-between gap-3 rounded-lg bg-danger-background px-3 py-2.5 text-sm text-danger-foreground"
    >
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}

/**
 * A drop zone with a keyboard alternative (invariant 12): a file dropped on it, or picked with its button, goes to
 * `onFiles`.
 */
export function DropZone({
  title,
  hint,
  onFiles,
}: {
  title: ReactNode;
  hint: ReactNode;
  onFiles: (files: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFiles([...event.dataTransfer.files]);
      }}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-1 rounded-lg border-2 border-dashed p-7 text-center text-sm text-text-secondary',
        over ? 'border-primary bg-accent' : 'border-border-strong',
      )}
    >
      <span className="text-base font-medium text-text-primary">{title}</span>
      {hint}
    </div>
  );
}
