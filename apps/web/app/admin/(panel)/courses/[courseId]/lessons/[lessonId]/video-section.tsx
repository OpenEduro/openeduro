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
} from '../../../../../../../lib/media-forms';
import { readDuration, uploadInParts, uploadWithTus } from '../../../../../../../lib/upload';
import {
  DropZone,
  linkButton,
  RefusalRow,
  UploadProgress,
  useBytes,
  useLeaveWarning,
  useRefusalText,
  useTransfer,
  type UploadRefusal,
} from '../../../../../media-ui';
import {
  completeLessonVideoAction,
  listUploadPartsAction,
  refreshLessonVideoAction,
  resumeLessonVideoAction,
  signUploadPartAction,
  startLessonVideoAction,
} from './media-actions';

/** How often a video's state is asked while Bunny processes it. */
const POLL_MS = 5000;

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

/** Sends a video to the platform's storage in parts; parts storage already has are skipped. */
async function sendToStorage(
  fileId: string,
  file: File,
  resuming: boolean,
  onProgress: (sent: number) => void,
) {
  const stored = resuming ? value(await listUploadPartsAction(fileId)) : [];
  const [parts, durationSeconds] = await Promise.all([
    uploadInParts({
      file,
      stored,
      signPart: async (part) => value(await signUploadPartAction(fileId, part)),
      onProgress,
    }),
    readDuration(file),
  ]);
  return { parts, durationSeconds };
}

/**
 * Mockup `LessonEditor`, "Wideo": none, uploading, processing, ready and failed (captions come later). A file is sent
 * straight to storage or to Bunny; picking the file of an unfinished upload again resumes it.
 */
export function VideoSection({
  lessonId,
  provider,
  video,
}: {
  lessonId: string;
  provider: VideoProvider;
  video: LessonVideoView | null;
}) {
  const t = useTranslations('web.courses.lesson.video');
  const ids = useId();
  const bytes = useBytes();
  const refusalText = useRefusalText();
  const inputRef = useRef<HTMLInputElement>(null);
  const { transfer, begin, end } = useTransfer();
  const [refusal, setRefusal] = useState<(UploadRefusal & { name: string }) | null>(null);
  const [confirming, setConfirming] = useState(false);
  useLeaveWarning(transfer !== null);

  // An unfinished upload continues with the provider it started at.
  const unfinished = video?.status === 'uploading' ? video : null;
  const rules = VIDEO_RULES[unfinished?.provider ?? provider];
  const types = typeList(Object.keys(rules.types));

  // Bunny reports its progress through the webhook; meanwhile the editor asks for the state itself.
  const polling =
    transfer === null &&
    video !== null &&
    (video.status === 'processing' || (video.status === 'uploading' && video.provider === 'bunny'));
  const videoId = video?.id;
  useEffect(() => {
    if (!polling || !videoId) return;
    const timer = setInterval(() => {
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
    const onProgress = begin(file);
    try {
      let id: string;
      let upload: VideoUpload;
      if (resuming && unfinished) {
        id = unfinished.id;
        upload = value(await resumeLessonVideoAction(lessonId, id));
      } else {
        ({ videoId: id, upload } = value(
          await startLessonVideoAction(lessonId, { name: file.name, size: file.size }),
        ));
      }
      const completion =
        upload.kind === 'storage'
          ? await sendToStorage(upload.fileId, file, resuming, onProgress)
          : await uploadWithTus({ videoId: id, file, upload, onProgress }).then(() => ({}));
      value(await completeLessonVideoAction(lessonId, id, completion));
    } catch (error) {
      setRefusal({
        kind: 'notice',
        notice: error instanceof Refused ? error.result.notice : 'uploadFailed',
        name: file.name,
      });
    } finally {
      end();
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
    if (transfer) return <UploadProgress transfer={transfer} hint={t('resumeHint')} />;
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

  const announcement =
    transfer || !video ? '' : video.status === 'uploading' ? '' : t(`announce.${video.status}`);
  const refusalNode = refusal
    ? refusalText(refusal, { name: refusal.name, types, maxBytes: rules.maxBytes })
    : null;

  return (
    <Card aria-labelledby={`${ids}-title`}>
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{t('title')}</CardTitle>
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
        <p role="status" className="sr-only">
          {announcement}
        </p>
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
  // The signed link is kept while the editor is open, so a refreshed page does not restart the player.
  const [playback] = useState(video.playback);
  return (
    <>
      <div className="aspect-video w-full overflow-hidden rounded-lg bg-neutral sm:w-72">
        {playback?.kind === 'embed' ? (
          <iframe
            src={playback.url}
            title={t('player', { name: video.name })}
            allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
            className="size-full border-0"
          />
        ) : playback?.kind === 'file' ? (
          <video
            src={playback.url}
            controls
            preload="metadata"
            aria-label={t('player', { name: video.name })}
            className="size-full"
          />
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
