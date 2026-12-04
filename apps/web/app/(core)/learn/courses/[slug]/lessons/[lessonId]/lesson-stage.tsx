'use client';

import type { LessonCompletion } from '@openeduro/courses/rules';
import { Alert, Button, cn, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { resumeAt, WATCH_REPORT_MS, WatchTracker } from '../../../../../../../lib/learning-view';
import { playerMessage, playerReport, PLAYER_EVENTS } from '../../../../../../../lib/player-js';
import { useFreshSource } from '../../../../../admin/media-ui';
import { reportWatchAction, setLessonCompletedAction, type WatchView } from './actions';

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

/** Reports what the player played: every ~15 seconds, when it pauses or ends, and when the page is left. */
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
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  });

  const flush = useCallback(() => {
    if (!enabled) return;
    const report = tracker.take();
    if (!report) return;
    queue.current = queue.current.then(async () => {
      const result = await reportWatchAction({ courseId, lessonId, ...report }).catch(() => null);
      if (result) onResultRef.current(result);
    });
  }, [enabled, tracker, courseId, lessonId]);

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = window.setInterval(flush, WATCH_REPORT_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      // Leaving the lesson within the app.
      flush();
    };
  }, [enabled, flush]);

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
      tracker.seek(at);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const report = playerReport(event.data);
      if (report?.event === 'ready') subscribe();
      else if (report?.event === 'timeupdate') tracker.update(report.seconds);
      else if (report?.event === 'pause' || report?.event === 'ended') flush();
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
function StepLink({ href, children }: { href: string | null; children: ReactNode }) {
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
      if (result.completed && !completedRef.current) {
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
              aria-pressed={completed}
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
            <p className="order-first col-span-2 flex h-10 items-center justify-center gap-2 text-sm font-medium sm:order-none sm:px-2">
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
