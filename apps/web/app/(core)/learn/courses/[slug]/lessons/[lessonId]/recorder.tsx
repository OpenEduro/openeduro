'use client';

import { RECORDING_MAX_MINUTES } from '@openeduro/assignments/rules';
import { Button } from '@openeduro/ui';
import { Circle, Mic, Square, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  deviceProblem,
  nearLimit,
  recordingName,
  recordingType,
  type RecordingKind,
} from '../../../../../../../lib/assignment-forms';
import { formatDuration } from '../../../../../../../lib/media-forms';
import { RefusalRow, useFocusRescue } from '../../../../../admin/media-ui';

/** Clear speech and a face, at about 12 MB a minute. */
const VIDEO_BITS = 1_500_000;
const AUDIO_BITS = 96_000;
const MAX_MS = RECORDING_MAX_MINUTES * 60_000;

type Phase =
  | { at: 'closed' }
  | { at: 'asking' }
  | { at: 'ready' | 'recording' }
  | { at: 'review'; file: File; url: string; seconds: number; cut: 'time' | 'size' | null };

const never = () => () => undefined;

/** Whether this browser records at all: never on the server, nor on a page without HTTPS. */
const useRecordingKinds = (): { video: boolean; audio: boolean } => {
  const supported = useSyncExternalStore(
    never,
    () => {
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return '';
      return (['video', 'audio'] as const)
        .filter((kind) => recordingType(kind, (mime) => MediaRecorder.isTypeSupported(mime)))
        .join();
    },
    () => '',
  );
  return { video: supported.includes('video'), audio: supported.includes('audio') };
};

/**
 * "Nagraj z kamery" (mockup StudentAssignment, ADR 0056): the camera or the microphone alone, at most
 * `RECORDING_MAX_MINUTES`, played back before it is used. `onUse` answers whether the recording arrived: until then it
 * stays here, so a lost connection does not lose it.
 */
export function Recorder({
  maxBytes,
  sending,
  onOpenChange,
  onUse,
}: {
  maxBytes: number;
  /** The recording is on its way. */
  sending: boolean;
  /** Whether a recording is being made or waits for a decision. */
  onOpenChange: (open: boolean) => void;
  onUse: (file: File, kind: RecordingKind) => Promise<boolean>;
}) {
  const t = useTranslations('web.assignment.recorder');
  const kinds = useRecordingKinds();
  const [kind, setKind] = useState<RecordingKind>('video');
  const [phase, setPhase] = useState<Phase>({ at: 'closed' });
  const [problem, setProblem] = useState<ReturnType<typeof deviceProblem>>();
  const [elapsed, setElapsed] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const urlRef = useRef<string | null>(null);
  /** Counts the requests for a device, so one answered after it was given up is switched off. */
  const requestRef = useRef(0);
  const previewRef = useRef<HTMLVideoElement>(null);
  const focus = useFocusRescue<HTMLDivElement>(
    (section) =>
      section?.querySelector<HTMLElement>('button:not([disabled])') ??
      section?.querySelector<HTMLElement>('[data-phase]') ??
      null,
  );

  function release() {
    requestRef.current += 1;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
  }

  function forget() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }

  // Leaving the screen switches the camera off.
  useEffect(
    () => () => {
      release();
      forget();
    },
    [],
  );

  const at = phase.at;
  useEffect(() => {
    if (previewRef.current && (at === 'ready' || at === 'recording')) {
      previewRef.current.srcObject = streamRef.current;
    }
  }, [at]);

  function close() {
    release();
    forget();
    setPhase({ at: 'closed' });
    onOpenChange(false);
  }

  async function open(next: RecordingKind) {
    release();
    forget();
    setKind(next);
    setProblem(undefined);
    setPhase({ at: 'asking' });
    onOpenChange(true);
    const request = requestRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video:
          next === 'video'
            ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      });
      if (requestRef.current !== request) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      // Unplugged, or taken by a call or another app: the recording ends with what there is.
      for (const track of stream.getTracks()) track.addEventListener('ended', lost, { once: true });
      setPhase({ at: 'ready' });
    } catch (error) {
      if (requestRef.current !== request) return;
      close();
      setProblem(deviceProblem(error instanceof Error ? error.name : ''));
    }
  }

  function lost() {
    const recorder = recorderRef.current;
    if (!recorder) {
      close();
      setProblem('busy');
    } else if (recorder.state !== 'inactive') recorder.stop();
  }

  function start() {
    try {
      record();
    } catch {
      close();
      setProblem('failed');
    }
  }

  function record() {
    const stream = streamRef.current;
    const type = recordingType(kind, (mime) => MediaRecorder.isTypeSupported(mime));
    if (!stream || !type) return;
    const recorder = new MediaRecorder(stream, {
      mimeType: type.mime,
      audioBitsPerSecond: AUDIO_BITS,
      ...(kind === 'video' ? { videoBitsPerSecond: VIDEO_BITS } : {}),
    });
    const chunks: Blob[] = [];
    let size = 0;
    let largest = 0;
    let cut: 'time' | 'size' | null = null;
    const startedAt = performance.now();
    const passed = () => performance.now() - startedAt;
    const stop = (why: 'time' | 'size') => {
      if (recorder.state === 'inactive') return;
      cut = why;
      recorder.stop();
    };
    const tick = () => {
      setElapsed(Math.floor(passed() / 1000));
      if (passed() >= MAX_MS) stop('time');
    };
    recorder.ondataavailable = ({ data }) => {
      chunks.push(data);
      size += data.size;
      largest = Math.max(largest, data.size);
      if (nearLimit(size, largest, maxBytes)) stop('size');
    };
    recorder.onstop = () => {
      clearInterval(timer);
      // Given up, not stopped.
      if (recorderRef.current !== recorder) return;
      const seconds = passed() / 1000;
      release();
      const name = recordingName(t('fileName'), type.extension, new Date());
      const file = new File(chunks, name, { type: type.mime.split(';')[0] });
      urlRef.current = URL.createObjectURL(file);
      setPhase({ at: 'review', file, url: urlRef.current, seconds, cut });
    };
    recorder.onerror = () => recorder.state !== 'inactive' && recorder.stop();
    recorderRef.current = recorder;
    setElapsed(0);
    recorder.start(1000);
    const timer = setInterval(tick, 250);
    setPhase({ at: 'recording' });
  }

  async function use(file: File) {
    if (await onUse(file, kind)) close();
  }

  if (!kinds.video && !kinds.audio) return null;
  const time = (seconds: number) => formatDuration(seconds);
  return (
    <div {...focus} className="flex flex-col gap-3">
      <p role="status" className="sr-only">
        {at === 'closed' ? '' : t(`said.${at}`, { max: RECORDING_MAX_MINUTES })}
      </p>
      {problem ? <RefusalRow>{t(`problems.${problem}`)}</RefusalRow> : null}
      {at === 'closed' ? (
        <div className="flex flex-wrap items-center gap-2">
          {kinds.video ? (
            <Button variant="outline" onClick={() => void open('video')}>
              <Video aria-hidden="true" />
              {t('camera')}
            </Button>
          ) : null}
          {kinds.audio ? (
            <Button variant="outline" onClick={() => void open('audio')}>
              <Mic aria-hidden="true" />
              {t('microphone')}
            </Button>
          ) : null}
          <span className="text-sm text-text-secondary">
            {t('limit', { max: RECORDING_MAX_MINUTES })}
          </span>
        </div>
      ) : (
        <div
          role="group"
          aria-label={t('title')}
          data-phase={at}
          tabIndex={-1}
          className="flex flex-col gap-3 rounded-lg border border-border p-4 outline-none"
        >
          {phase.at === 'asking' ? (
            <>
              <p>{t('asking')}</p>
              <div>
                <Button variant="ghost" onClick={close}>
                  {t('giveUp')}
                </Button>
              </div>
            </>
          ) : null}
          {phase.at === 'ready' || phase.at === 'recording' ? (
            <>
              {kind === 'video' ? (
                <video
                  ref={previewRef}
                  autoPlay
                  muted
                  playsInline
                  aria-label={t('preview')}
                  className="max-h-[50vh] w-full -scale-x-100 rounded-md bg-black"
                />
              ) : (
                <p className="flex items-center gap-2">
                  <Mic aria-hidden="true" className="size-5 text-text-secondary" />
                  {t('microphoneOn')}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                {phase.at === 'ready' ? (
                  <Button key="start" onClick={start}>
                    <Circle aria-hidden="true" className="fill-current" />
                    {t('start')}
                  </Button>
                ) : (
                  <Button key="stop" onClick={() => recorderRef.current?.stop()}>
                    <Square aria-hidden="true" className="fill-current" />
                    {t('stop')}
                  </Button>
                )}
                {phase.at === 'recording' ? (
                  <span className="font-mono text-sm tabular-nums">
                    {t('elapsed', { time: time(elapsed), max: time(MAX_MS / 1000) })}
                  </span>
                ) : null}
                <Button variant="ghost" onClick={close}>
                  {t('giveUp')}
                </Button>
              </div>
            </>
          ) : null}
          {phase.at === 'review' ? (
            <>
              {phase.cut ? (
                <p className="text-sm">{t(`cut.${phase.cut}`, { max: RECORDING_MAX_MINUTES })}</p>
              ) : null}
              {kind === 'video' ? (
                // The student's own recording has no captions.
                <video
                  controls
                  playsInline
                  aria-label={t('recorded', { time: time(phase.seconds) })}
                  src={phase.url}
                  className="max-h-[50vh] w-full rounded-md bg-black"
                />
              ) : (
                <audio
                  controls
                  aria-label={t('recorded', { time: time(phase.seconds) })}
                  src={phase.url}
                  className="w-full"
                />
              )}
              <p className="text-sm text-text-secondary">
                {t('recorded', { time: time(phase.seconds) })}
              </p>
              {sending ? null : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button onClick={() => void use(phase.file)}>{t('use')}</Button>
                  <Button variant="outline" onClick={() => void open(kind)}>
                    {t('again')}
                  </Button>
                  <Button variant="ghost" onClick={close}>
                    {t('discard')}
                  </Button>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
