'use client';

import type { LessonCompletion } from '@openeduro/courses/rules';
import { Alert, Button, cn, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { resumeAt, WATCH_REPORT_MS, WatchTracker } from '../../../../../../../lib/learning-view';
import { playerMessage, playerReport, PLAYER_EVENTS } from '../../../../../../../lib/player-js';
import { useFreshSource } from '../../../../../admin/media-ui';
import type { WatchView } from '../../../../../../../lib/watch-report';
import { reportWatchAction, setLessonCompletedAction } from './actions';

/** Where the last report goes when the page is left (`app/(core)/learn/api/watch/route.ts`). */
const WATCH_BEACON_PATH = '/learn/api/watch';

/** The server saves a lesson's reports at least 5 s apart (enrolments' HEARTBEAT_MIN_SECONDS); a little margin. */
const WATCH_REPORT_GAP_MS = 5_500;

/** What the lesson plays (signed, short-lived links; invariant 11). */
export type StageMedia =
  | { kind: 'video-file'; url: string; durationSeconds: number | null }
  | { kind: 'video-embed'; url: string; durationSeconds: number | null }
  | { kind: 'video-pending' }
  | { kind: 'audio'; url: string };

export interface StageProgress {
  completed: boolean;
  watchedPercent: number | null;
  positionSeconds: number;
}

/**
 * Sends a report that must outlive the page: the browser delivers a beacon after the page is gone, where a server
 * action's request would be cancelled. Falls back to a request kept alive the same way.
 */
function sendBeacon(body: string): void {
  if (navigator.sendBeacon?.(WATCH_BEACON_PATH, body)) return;
  void fetch(WATCH_BEACON_PATH, { method: 'POST', body, keepalive: true }).catch(() => undefined);
}

/**
 * Reports what the player played: every ~15 seconds and when it pauses or ends (a server action, whose answer updates
 * the lesson), and once more as a beacon when the student leaves the page or the lesson. A report that never reached
 * the server gives its seconds back to the next one.
 */
function useWatchReports({
  courseId,
  lessonId,
  enabled,
  startAt,
  onResult,
}: {
  courseId: string;
  lessonId: string;
  enabled: boolean;
  startAt: number;
  onResult: (result: WatchView) => void;
}) {
  const [tracker] = useState(() => new WatchTracker(startAt));
  // One report at a time, in order: the server counts each against the time since the previous one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);
  /** When the last report went out (`performance.now()`), to keep the server's 5 s between saved reports. */
  const lastSent = useRef<number | null>(null);
  const later = useRef<number | undefined>(undefined);
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  });

  /** How long until a report may be saved again. */
  const wait = useCallback(
    () =>
      lastSent.current === null
        ? 0
        : Math.max(0, lastSent.current + WATCH_REPORT_GAP_MS - performance.now()),
    [],
  );

  const flush = useCallback(() => {
    if (!enabled) return;
    const delay = wait();
    if (delay > 0) {
      // A pause or the end right after a report: it goes out once the server saves again.
      window.clearTimeout(later.current);
      later.current = window.setTimeout(flush, delay);
      return;
    }
    const report = tracker.take();
    if (!report) return;
    lastSent.current = performance.now();
    queue.current = queue.current.then(async () => {
      try {
        const result = await reportWatchAction({ courseId, lessonId, ...report });
        if (result?.skipped) {
          // Too soon after the last saved one (e.g. after a reload): its seconds go out with the next.
          tracker.restore(report);
          window.clearTimeout(later.current);
          later.current = window.setTimeout(flush, WATCH_REPORT_GAP_MS);
        }
        if (result && mounted.current) onResultRef.current(result);
      } catch {
        tracker.restore(report);
      }
    });
  }, [enabled, tracker, courseId, lessonId, wait]);

  const flushOnLeave = useCallback(() => {
    if (!enabled) return;
    const send = () => {
      const report = tracker.take();
      if (report) sendBeacon(JSON.stringify({ courseId, lessonId, ...report }));
    };
    // Right after a report the server would not save it: wait while the page (or the app) is still there.
    const delay = wait();
    if (delay > 0) window.setTimeout(send, delay);
    else send();
  }, [enabled, tracker, courseId, lessonId, wait]);

  useEffect(() => {
    mounted.current = true;
    if (!enabled) return undefined;
    const timer = window.setInterval(flush, WATCH_REPORT_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushOnLeave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushOnLeave);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      window.clearTimeout(later.current);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushOnLeave);
      // Leaving the lesson within the app.
      flushOnLeave();
    };
  }, [enabled, flush, flushOnLeave]);

  return { tracker, flush };
}

interface PlayerProps {
  url: string;
  label: string;
  tracker: WatchTracker;
  flush: () => void;
  /** Where to start: the saved position (none in a preview). */
  resume: number;
  durationSeconds: number | null;
}

/** A video from the installation's storage, in the browser's own player. */
function FilePlayer({ url, label, tracker, flush, resume, durationSeconds }: PlayerProps) {
  const { src, onError } = useFreshSource(url);
  const element = useRef<HTMLVideoElement>(null);
  const resumed = useRef(false);
  // Once the video's length is known: start at the saved position (once), and count from where it stands.
  const ready = useCallback(
    (video: HTMLVideoElement) => {
      if (!resumed.current) {
        resumed.current = true;
        const length = Number.isFinite(video.duration) ? video.duration : durationSeconds;
        const at = resumeAt(resume, length);
        if (at > 0) video.currentTime = at;
      }
      tracker.seek(video.currentTime);
    },
    [resume, durationSeconds, tracker],
  );
  // The server's markup starts loading the video before React listens: it may know its length already.
  useEffect(() => {
    const video = element.current;
    if (video && video.readyState >= HTMLMediaElement.HAVE_METADATA) ready(video);
  }, [ready]);
  return (
    <video
      ref={element}
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      onError={onError}
      onLoadedMetadata={(event) => ready(event.currentTarget)}
      onTimeUpdate={(event) =>
        tracker.update(event.currentTarget.currentTime, event.currentTarget.playbackRate)
      }
      onSeeked={(event) => tracker.seek(event.currentTarget.currentTime)}
      onPause={flush}
      onEnded={flush}
      className="size-full bg-black"
    />
  );
}

/**
 * Bunny's embedded player, driven with player.js messages (ADR 0029): it reports its time, pauses and end, and starts
 * at the saved position. Only messages from the player's own frame and origin count.
 */
function EmbedPlayer({ url, label, tracker, flush, resume, durationSeconds }: PlayerProps) {
  const [src] = useState(url);
  const frame = useRef<HTMLIFrameElement>(null);
  const resumed = useRef(false);
  const reported = useRef(false);

  useEffect(() => {
    const origin = new URL(src).origin;
    const post = (method: string, value?: unknown) =>
      frame.current?.contentWindow?.postMessage(playerMessage(method, value), origin);
    const subscribe = () => {
      for (const event of PLAYER_EVENTS) post('addEventListener', event);
      if (resumed.current) return;
      resumed.current = true;
      const at = resumeAt(resume, durationSeconds);
      if (at > 0) post('setCurrentTime', at);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const report = playerReport(event.data);
      if (report?.event === 'ready') subscribe();
      else if (report?.event === 'timeupdate') {
        // Counting starts where the player says it is, whether or not it took the saved position.
        if (reported.current) tracker.update(report.seconds);
        else tracker.seek(report.seconds);
        reported.current = true;
      } else if (report?.event === 'pause' || report?.event === 'ended') flush();
    };
    window.addEventListener('message', onMessage);
    // The player may have been ready before this listener: ask for its events now too.
    for (const event of PLAYER_EVENTS) post('addEventListener', event);
    return () => window.removeEventListener('message', onMessage);
  }, [src, resume, durationSeconds, tracker, flush]);

  return (
    <iframe
      ref={frame}
      src={src}
      title={label}
      allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
      className="size-full border-0"
    />
  );
}

function AudioPlayer({ url, label }: { url: string; label: string }) {
  const { src, onError } = useFreshSource(url);
  return (
    <audio
      src={src}
      controls
      preload="metadata"
      aria-label={label}
      onError={onError}
      className="w-full"
    />
  );
}

const navLink =
  'inline-flex h-11 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-medium text-text-primary hover:bg-surface-muted sm:h-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** "‹ Poprzednia" / "Następna ›"; shown disabled at the ends of the program. */
export function StepLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) {
    return (
      <span aria-disabled="true" className={cn(navLink, 'opacity-50 hover:bg-transparent')}>
        {children}
      </span>
    );
  }
  return (
    <Link href={href} className={navLink}>
      {children}
    </Link>
  );
}

/**
 * The lesson itself (mockups Lesson, LessonMobile): its player, title and place in the course, the way to the
 * previous and next lessons, and its completion: "Oznacz jako ukończoną" for lessons completed with the button,
 * "Obejrzano X%" for those completed by watching, updated as the player reports. In a preview nothing is recorded.
 */
export function LessonStage({
  courseId,
  lessonId,
  title,
  heading,
  media,
  completion,
  initial,
  preview,
  previousHref,
  nextHref,
}: {
  courseId: string;
  lessonId: string;
  title: string;
  heading: ReactNode;
  media: StageMedia | null;
  completion: LessonCompletion;
  initial: StageProgress;
  preview: boolean;
  previousHref: string | null;
  nextHref: string | null;
}) {
  const t = useTranslations('web.learn.lesson');
  const router = useRouter();
  const [completed, setCompleted] = useState(initial.completed);
  const [watched, setWatched] = useState(initial.watchedPercent ?? 0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const savingRef = useRef(false);
  const completedRef = useRef(initial.completed);
  const isVideo = media?.kind === 'video-file' || media?.kind === 'video-embed';
  const resume = preview ? 0 : initial.positionSeconds;

  const { tracker, flush } = useWatchReports({
    courseId,
    lessonId,
    enabled: isVideo && !preview,
    startAt: resume,
    onResult: (result) => {
      setWatched(result.watchedPercent);
      // While the button saves, its answer decides; a report sent before it may tell the old state.
      if (result.completed && !completedRef.current && !savingRef.current) {
        completedRef.current = true;
        setCompleted(true);
        // The program beside the lesson and the course's progress follow.
        router.refresh();
      }
    },
  });

  async function toggle() {
    if (preview || savingRef.current) return;
    const next = !completed;
    savingRef.current = true;
    setSaving(true);
    setFailed(false);
    const result = await setLessonCompletedAction({ courseId, lessonId, completed: next }).catch(
      () => null,
    );
    savingRef.current = false;
    setSaving(false);
    if (!result?.ok) {
      setFailed(true);
      return;
    }
    completedRef.current = next;
    setCompleted(next);
    router.refresh();
  }

  const playerProps = { tracker, flush, resume, label: t('video', { title }) };
  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {media?.kind === 'video-file' ? (
        <div className="aspect-video overflow-hidden rounded-xl bg-black">
          <FilePlayer {...playerProps} url={media.url} durationSeconds={media.durationSeconds} />
        </div>
      ) : null}
      {media?.kind === 'video-embed' ? (
        <div className="aspect-video overflow-hidden rounded-xl bg-black">
          <EmbedPlayer {...playerProps} url={media.url} durationSeconds={media.durationSeconds} />
        </div>
      ) : null}
      {media?.kind === 'video-pending' ? (
        <div className="flex aspect-video items-center justify-center rounded-xl bg-surface-muted p-6 text-center text-text-secondary">
          {t('videoPending')}
        </div>
      ) : null}
      {media?.kind === 'audio' ? (
        <AudioPlayer url={media.url} label={t('audio', { title })} />
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0">{heading}</div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <StepLink href={previousHref}>{t('previous')}</StepLink>
          {completion === 'button' ? (
            <Button
              aria-disabled={preview || saving || undefined}
              aria-busy={saving || undefined}
              onClick={toggle}
              className={cn(
                'order-first col-span-2 h-12 text-base sm:order-none sm:h-10 sm:text-sm',
                completed &&
                  'bg-success-background text-success-foreground hover:bg-success-background',
              )}
            >
              {completed ? t('completed') : t('markCompleted')}
            </Button>
          ) : completed || isVideo || watched > 0 ? (
            <p
              role="status"
              className="order-first col-span-2 flex h-10 items-center justify-center gap-2 text-sm font-medium sm:order-none sm:px-2"
            >
              {completed ? <span className="text-success-foreground">{t('completed')}</span> : null}
              {isVideo || watched > 0 ? (
                <span className="text-text-secondary">{t('watched', { percent: watched })}</span>
              ) : null}
            </p>
          ) : null}
          <StepLink href={nextHref}>{t('next')}</StepLink>
        </div>
      </div>
      {failed ? <Alert tone="error">{t('saveFailed')}</Alert> : null}
    </div>
  );
}
