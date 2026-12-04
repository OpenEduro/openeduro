'use client';

import { FILE_RULES } from '@openeduro/files/rules';
import { Button, Card, CardContent, CardHeader, CardTitle } from '@openeduro/ui';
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
  type UploadRefusal,
} from '../../../../../media-ui';
import {
  abortUploadAction,
  completeLessonFileAction,
  removeLessonAudioAction,
  startLessonFileAction,
} from './media-actions';

const RULE = FILE_RULES.audio;
const TYPES = typeList(Object.keys(RULE.types));

/** The audio lesson's recording (PLAN 2.2): upload an MP3, listen to it, replace or remove it. */
export function AudioSection({
  lessonId,
  audio,
  onBusyChange,
}: {
  lessonId: string;
  audio: StoredFileView | null;
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations('web.courses.lesson.audio');
  const ids = useId();
  const bytes = useBytes();
  const refusalText = useRefusalText();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focus = useFocusRescue<HTMLElement>(() => headingRef.current);
  const { transfer, begin, end, cancel, announcement } = useTransfer(onBusyChange);
  const [refusal, setRefusal] = useState<(UploadRefusal & { name: string }) | null>(null);
  const [removing, setRemoving] = useState(false);
  useLeaveWarning(transfer !== null);

  async function send(file: File) {
    setRefusal(null);
    const problem = fileProblem('audio', file);
    if (problem) {
      setRefusal({ kind: 'problem', problem, name: file.name });
      return;
    }
    const { onProgress, signal } = begin(file);
    const result = await sendFile(file, {
      start: () => startLessonFileAction(lessonId, 'audio', { name: file.name, size: file.size }),
      complete: (fileId) => completeLessonFileAction(lessonId, 'audio', fileId),
      abort: abortUploadAction,
      onProgress,
      signal,
    });
    end(transferEnd(result));
    if (!result.ok && result.notice !== 'cancelled') {
      setRefusal({ kind: 'notice', notice: result.notice, name: file.name });
    }
  }

  async function remove() {
    if (removing) return;
    setRemoving(true);
    setRefusal(null);
    const result = await removeLessonAudioAction(lessonId).catch(() => null);
    setRemoving(false);
    if (!result?.ok) {
      setRefusal({ kind: 'notice', notice: result?.notice ?? 'unexpected', name: '' });
    }
  }

  const pick = () => inputRef.current?.click();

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
          accept=".mp3,audio/mpeg"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void send(file);
          }}
        />
        <UploadStatus text={announcement} />
        <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border p-4">
          {transfer ? (
            <UploadProgress transfer={transfer} onCancel={cancel} />
          ) : audio ? (
            <div key={audio.id} className="flex min-w-0 flex-1 flex-col gap-3">
              <span className="font-medium break-all">
                {t('file', { name: audio.name, size: bytes(audio.size) })}
              </span>
              <AudioPlayer audio={audio} label={t('player', { name: audio.name })} />
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={pick}>
                  {t('replace')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={remove}
                  aria-busy={removing || undefined}
                  className="text-danger-foreground"
                >
                  {t('remove')}
                </Button>
              </div>
            </div>
          ) : (
            <DropZone
              title={
                <span>
                  {t.rich('drop', {
                    pick: (chunks) => (
                      <button type="button" onClick={pick} className={linkButton}>
                        {chunks}
                      </button>
                    ),
                  })}
                </span>
              }
              hint={t('rules', { types: TYPES, max: bytes(RULE.maxBytes) })}
              onFiles={([file]) => {
                if (file) void send(file);
              }}
            />
          )}
        </div>
        {refusal ? (
          <RefusalRow>
            {refusalText(refusal, { name: refusal.name, types: TYPES, maxBytes: RULE.maxBytes })}
          </RefusalRow>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * The signed link is kept while the editor is open, so a refreshed page does not restart the player; an expired one
 * is replaced once by a fresh one.
 */
function AudioPlayer({ audio, label }: { audio: StoredFileView; label: string }) {
  const { src, onError } = useFreshSource(audio.url);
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
