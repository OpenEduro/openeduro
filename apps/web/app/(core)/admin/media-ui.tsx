'use client';

import { LESSON_FILES_MAX } from '@openeduro/courses/rules';
import { Button, cn, Progress } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import {
  formatBytes,
  type FileProblem,
  type MediaNotice,
  type TransferEnd,
} from '../../../lib/media-forms';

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

/** What `begin` hands to the transfer: its progress callback, its abort signal and whether the user cancelled it. */
export interface TransferHandle {
  onProgress: (sent: number) => void;
  signal: AbortSignal;
  cancelledByUser: () => boolean;
}

/**
 * One transfer of a section at a time: its progress, an abort signal that "Anuluj wysyłanie" and leaving the screen
 * (unmounting) trigger, and a polite announcement when it starts and ends (WCAG 4.1.3; not every percent).
 * `onBusyChange` tells the screen while a transfer runs.
 */
export function useTransfer(onBusyChange?: (busy: boolean) => void) {
  const t = useTranslations('web.media');
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const running = useRef<{ controller: AbortController; name: string; byUser: boolean } | null>(
    null,
  );
  const busy = useRef(onBusyChange);
  useEffect(() => {
    busy.current = onBusyChange;
  }, [onBusyChange]);
  // Leaving the screen stops the transfer instead of letting it run unseen.
  useEffect(() => () => running.current?.controller.abort(), []);

  const begin = useCallback(
    (file: File): TransferHandle => {
      running.current?.controller.abort();
      const current = { controller: new AbortController(), name: file.name, byUser: false };
      running.current = current;
      setTransfer({ name: file.name, sent: 0, total: file.size });
      setAnnouncement(t('started', { name: file.name }));
      busy.current?.(true);
      return {
        onProgress: (sent) => setTransfer((shown) => shown && { ...shown, sent }),
        signal: current.controller.signal,
        cancelledByUser: () => current.byUser,
      };
    },
    [t],
  );
  const end = useCallback(
    (how: TransferEnd) => {
      const name = running.current?.name ?? '';
      running.current = null;
      busy.current?.(false);
      // A failure is announced by its alert.
      setAnnouncement(
        how === 'done'
          ? t('finished', { name })
          : how === 'cancelled'
            ? t('cancelledFile', { name })
            : '',
      );
      // In a transition: it then lands with the page refreshed by the server action, so the old state never flashes.
      startTransition(() => setTransfer(null));
    },
    [t],
  );
  const cancel = useCallback(() => {
    if (!running.current) return;
    running.current.byUser = true;
    running.current.controller.abort();
  }, []);
  return { transfer, begin, end, cancel, announcement };
}

/** The transfer's announcement, read politely by screen readers. */
export function UploadStatus({ text }: { text: string }) {
  return (
    <p role="status" className="sr-only">
      {text}
    </p>
  );
}

/** A file on its way (mockup LessonEditor: "lekcja.mp4 · wysyłanie 46%", "1,9 GB z 4,1 GB"), with "Anuluj wysyłanie". */
export function UploadProgress({
  transfer,
  hint,
  onCancel,
}: {
  transfer: Transfer;
  hint?: ReactNode;
  onCancel: () => void;
}) {
  const t = useTranslations('web.media');
  const bytes = useBytes();
  const percent =
    transfer.total > 0 ? Math.min(100, Math.floor((transfer.sent / transfer.total) * 100)) : 0;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <span className="flex items-center justify-between gap-3">
        <span className="truncate font-medium">
          {t('uploading', { name: transfer.name, percent })}
        </span>
        <Button variant="ghost" size="sm" onClick={onCancel} className="shrink-0">
          {t('cancel')}
        </Button>
      </span>
      <Progress aria-label={t('progress')} value={percent} />
      <span className="text-sm text-text-secondary">
        {t('sent', { sent: bytes(transfer.sent), total: bytes(transfer.total) })}
        {hint ? <> · {hint}</> : null}
      </span>
    </div>
  );
}

/**
 * Keeps the keyboard focus in a section whose content is replaced (an upload starts or ends, a row is removed): when
 * the focused element disappears, focus moves to `target` instead of the page's body (WCAG 2.4.3). Spread the
 * handlers on the section.
 */
export function useFocusRescue<T extends HTMLElement>(
  target: (section: T | null) => HTMLElement | null,
) {
  const inside = useRef(false);
  const section = useRef<T>(null);
  useLayoutEffect(() => {
    if (!inside.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    target(section.current)?.focus();
  });
  return {
    ref: section,
    onFocus: () => {
      inside.current = true;
    },
    onBlur: (event: FocusEvent) => {
      const next = event.relatedTarget;
      // Focus moving elsewhere leaves the section; a removed element keeps it (its focus is rescued).
      inside.current =
        next instanceof Node
          ? Boolean(section.current?.contains(next))
          : !(event.target as Node).isConnected;
    },
  };
}

/**
 * A signed media link that may expire while the editor is open: on the player's first error the page is refreshed
 * once, and the new link replaces it.
 */
export function useFreshSource(url: string): { src: string; onError: () => void } {
  const router = useRouter();
  const [src, setSrc] = useState(url);
  const refreshed = useRef(false);
  useEffect(() => {
    if (refreshed.current) setSrc(url);
  }, [url]);
  const onError = useCallback(() => {
    if (refreshed.current) return;
    refreshed.current = true;
    router.refresh();
  }, [router]);
  return { src, onError };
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
      onDragLeave={(event) => {
        // Moving over the zone's own text is not leaving it.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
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
