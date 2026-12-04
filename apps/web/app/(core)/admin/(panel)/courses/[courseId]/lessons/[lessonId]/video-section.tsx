'use client';

import { cleanFileName } from '@openeduro/files/rules';
import type { VideoUpload } from '@openeduro/video';
import { VIDEO_RULES, type VideoProvider } from '@openeduro/video/rules';
import { Button, Card, CardContent, CardHeader, CardTitle, cn, Dialog } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import {
  failureCode,
  formatDuration,
  typeList,
  videoProblem,
  type LessonVideoView,
  type MediaResult,
} from '../../../../../../../../lib/media-forms';
import {
  UploadFailed,
  readDuration,
  uploadInParts,
  uploadWithTus,
} from '../../../../../../../../lib/upload';
import {
  DropZone,
  linkButton,
  RefusalRow,
  UploadProgress,
  UploadStatus,
  useBytes,
  useFocusRescue,
  useFreshSource,
  useLeaveWarning,
  useRefusalText,
  useTransfer,
  type TransferHandle,
  type UploadRefusal,
} from '../../../../../media-ui';
import {
  cancelLessonVideoAction,
  completeLessonVideoAction,
  listUploadPartsAction,
  refreshLessonVideoAction,
  resumeLessonVideoAction,
  signUploadPartAction,
  startLessonVideoAction,
} from './media-actions';

/** How often a video's state is asked while Bunny processes it, and for how long at most. */
const POLL_MS = 5000;
const POLL_FOR_MS = 30 * 60 * 1000;

/** A refusal of a module on the way, carried out of the upload's steps. */
class Refused extends Error {
  readonly result: Extract<MediaResult, { ok: false }>;

  constructor(result: Extract<MediaResult, { ok: false }>) {
    super(result.notice);
    this.name = 'Refused';
    this.result = result;
  }
}

function value<T>(result: MediaResult<T>): T {
  if (!result.ok) throw new Refused(result);
  return result.value;
}

/** Stops between the upload's steps once it was cancelled or the editor closed. */
function stillWanted(signal: AbortSignal): void {
  if (signal.aborted) throw new UploadFailed(true);
}

/** Sends a video to the platform's storage in parts; parts storage already has are skipped. */
async function sendToStorage(
  fileId: string,
  file: File,
  resuming: boolean,
  { onProgress, signal }: TransferHandle,
) {
  const stored = resuming ? value(await listUploadPartsAction(fileId)) : [];
  stillWanted(signal);
  const [parts, durationSeconds] = await Promise.all([
    uploadInParts({
      file,
      stored,
      signPart: async (part) => value(await signUploadPartAction(fileId, part)),
      onProgress,
      signal,
    }),
    readDuration(file),
  ]);
  return { parts, durationSeconds };
}

/**
 * Mockup `LessonEditor`, "Wideo": none, uploading, processing, ready and failed (captions come later). A file is sent
 * straight to storage or to Bunny; picking the file of an unfinished upload again resumes it. "Anuluj wysyłanie"
 * removes the video being sent; closing the editor stops the transfer and leaves it to resume.
 */
export function VideoSection({
  lessonId,
  provider,
  video,
  onBusyChange,
}: {
  lessonId: string;
  provider: VideoProvider;
  video: LessonVideoView | null;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations('web.courses.lesson.video');
  const ids = useId();
  const bytes = useBytes();
  const refusalText = useRefusalText();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focus = useFocusRescue<HTMLElement>(() => headingRef.current);
  const { transfer, begin, end, cancel, announcement } = useTransfer(onBusyChange);
  const [refusal, setRefusal] = useState<(UploadRefusal & { name: string }) | null>(null);
  const [confirming, setConfirming] = useState(false);
  useLeaveWarning(transfer !== null);

  // An unfinished upload continues with the provider it started at.
  const unfinished = video?.status === 'uploading' ? video : null;
  const rules = VIDEO_RULES[unfinished?.provider ?? provider];
  const types = typeList(Object.keys(rules.types));

  // Bunny reports its progress through the webhook; meanwhile the editor asks for the state itself, while the tab is
  // seen and for half an hour at most (an upload abandoned at Bunny stays "uploading").
  const polling =
    transfer === null &&
    video !== null &&
    (video.status === 'processing' || (video.status === 'uploading' && video.provider === 'bunny'));
  const videoId = video?.id;
  useEffect(() => {
    if (!polling || !videoId) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) {
        clearInterval(timer);
        return;
      }
      if (document.hidden) return;
      refreshLessonVideoAction(lessonId, videoId).catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, lessonId, videoId]);

  function pick() {
    setConfirming(false);
    inputRef.current?.click();
  }

  async function send(file: File) {
    setRefusal(null);
    const resuming =
      unfinished !== null &&
      unfinished.name === cleanFileName(file.name) &&
      unfinished.size === file.size;
    const problem = videoProblem(resuming ? (unfinished?.provider ?? provider) : provider, file);
    if (problem) {
      setRefusal({ kind: 'problem', problem, name: file.name });
      return;
    }
    const handle = begin(file);
    let id: string | null = resuming && unfinished ? unfinished.id : null;
    try {
      let upload: VideoUpload;
      if (id) {
        upload = value(await resumeLessonVideoAction(lessonId, id));
      } else {
        const started = value(
          await startLessonVideoAction(lessonId, { name: file.name, size: file.size }),
        );
        id = started.videoId;
        upload = started.upload;
      }
      stillWanted(handle.signal);
      const videoOf = id;
      const completion =
        upload.kind === 'storage'
          ? await sendToStorage(upload.fileId, file, resuming, handle)
          : await uploadWithTus({ videoId: videoOf, file, upload, ...handle }).then(() => ({}));
      stillWanted(handle.signal);
      value(await completeLessonVideoAction(lessonId, videoOf, completion));
      end('done');
    } catch (error) {
      if (handle.signal.aborted) {
        // Cancelled: the video goes. Editor closed: it stays, to resume with the same file.
        if (handle.cancelledByUser() && id) {
          await cancelLessonVideoAction(lessonId, id).catch(() => undefined);
        }
        end('cancelled');
        return;
      }
      setRefusal({
        kind: 'notice',
        notice: error instanceof Refused ? error.result.notice : 'uploadFailed',
        name: file.name,
      });
      end('failed');
    }
  }

  const dropZone = (title?: string) => (
    <DropZone
      title={
        <>
          {title ? <span className="block">{title}</span> : null}
          {t.rich('drop', {
            pick: (chunks) => (
              <button type="button" onClick={pick} className={linkButton}>
                {chunks}
              </button>
            ),
          })}
        </>
      }
      hint={t('rules', { types, max: bytes(rules.maxBytes) })}
      onFiles={([file]) => {
        if (file) void send(file);
      }}
    />
  );

  function body() {
    if (transfer) {
      return <UploadProgress transfer={transfer} hint={t('resumeHint')} onCancel={cancel} />;
    }
    if (!video) return dropZone();
    if (video.status === 'uploading') {
      return dropZone(t('interrupted', { name: video.name }));
    }
    if (video.status === 'processing') {
      return (
        <div className="flex flex-1 flex-col gap-1">
          <span className="font-medium">{t('processing')}</span>
          <span className="text-sm text-text-secondary">{t('processingHint')}</span>
        </div>
      );
    }
    if (video.status === 'failed') {
      const code = failureCode(video.failure);
      return (
        <div className="flex flex-1 flex-col items-start gap-1 text-danger-foreground">
          <span className="font-semibold">{t('failed')}</span>
          <span className="text-sm">{code ? t('failedCode', { code }) : t('failedHint')}</span>
          <button type="button" onClick={pick} className={cn(linkButton, 'text-danger-foreground')}>
            {t('retry')}
          </button>
        </div>
      );
    }
    return <ReadyVideo key={video.id} video={video} onReplace={() => setConfirming(true)} />;
  }

  const stateAnnouncement =
    transfer || !video || video.status === 'uploading' ? '' : t(`announce.${video.status}`);
  const refusalNode = refusal
    ? refusalText(refusal, { name: refusal.name, types, maxBytes: rules.maxBytes })
    : null;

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
        <p className="text-sm text-text-secondary">{t('description')}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={Object.keys(rules.types)
            .map((extension) => `.${extension}`)
            .join(',')}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void send(file);
          }}
        />
        <UploadStatus text={announcement} />
        <UploadStatus text={stateAnnouncement} />
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border p-4">
          {body()}
        </div>
        {refusalNode ? <RefusalRow>{refusalNode}</RefusalRow> : null}
        <Dialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t('replaceTitle')}
          description={t('replaceDescription')}
          closeLabel={t('cancel')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {t('cancel')}
              </Button>
              <Button onClick={pick}>{t('replaceConfirm')}</Button>
            </>
          }
        />
      </CardContent>
    </Card>
  );
}

/** "✓ Gotowe": the video with its player, and "Zamień plik". */
function ReadyVideo({ video, onReplace }: { video: LessonVideoView; onReplace: () => void }) {
  const t = useTranslations('web.courses.lesson.video');
  const playback = video.playback;
  return (
    <>
      <div className="aspect-video w-full overflow-hidden rounded-lg bg-neutral sm:w-72">
        {playback?.kind === 'embed' ? (
          <EmbeddedPlayer url={playback.url} title={t('player', { name: video.name })} />
        ) : playback?.kind === 'file' ? (
          <FilePlayer url={playback.url} label={t('player', { name: video.name })} />
        ) : null}
      </div>
      <div className="flex min-w-56 flex-1 flex-col items-start gap-1">
        <span className="font-medium break-all">{video.name}</span>
        {video.durationSeconds !== null ? (
          <span className="text-sm text-text-secondary">
            {t('duration', { duration: formatDuration(video.durationSeconds) })}
          </span>
        ) : null}
        <span className="text-sm font-medium text-success-foreground">
          {video.resolutions.length > 0
            ? t('readyResolutions', { resolutions: video.resolutions.join(' / ') })
            : t('ready')}
        </span>
        <button type="button" onClick={onReplace} className={linkButton}>
          {t('replace')}
        </button>
      </div>
    </>
  );
}

/** Bunny's player; its signed address is kept while the editor is open, so a refresh does not restart it. */
function EmbeddedPlayer({ url, title }: { url: string; title: string }) {
  const [src] = useState(url);
  return (
    <iframe
      src={src}
      title={title}
      allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
      loading="lazy"
      className="size-full border-0"
    />
  );
}

/** A stored video; an expired link is replaced once by a fresh one. */
function FilePlayer({ url, label }: { url: string; label: string }) {
  const { src, onError } = useFreshSource(url);
  return (
    <video
      src={src}
      controls
      preload="metadata"
      aria-label={label}
      onError={onError}
      className="size-full"
    />
  );
}
