// Browser only: sends files straight to storage or to Bunny with what a server action signed (ADR 0024). The
// credentials never reach the browser; storage refuses a body of another size or type than the one signed.
import type { UploadTarget } from '@openeduro/files';
import type { VideoUpload } from '@openeduro/video';
import { partsToSend, type MediaResult } from './media-forms';

export type OnProgress = (bytesSent: number) => void;

/** A failed or refused transfer; `aborted` when the page stopped it. */
export class UploadFailed extends Error {
  readonly aborted: boolean;

  constructor(aborted = false) {
    super(aborted ? 'Upload aborted' : 'Upload failed');
    this.name = 'UploadFailed';
    this.aborted = aborted;
  }
}

/** A transfer without any progress for this long is stalled: it is stopped and counts as failed. */
export const STALL_MS = 60_000;

/** Sends `body` with the signed request; answers storage's ETag (needed for the parts of a multipart upload). */
export function putBody(
  target: UploadTarget,
  body: Blob,
  { onProgress, signal }: { onProgress?: OnProgress; signal?: AbortSignal } = {},
): Promise<string | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadFailed(true));
      return;
    }
    const request = new XMLHttpRequest();
    let stalled = false;
    let timer = setTimeout(stall, STALL_MS);
    function stall() {
      stalled = true;
      request.abort();
    }
    const stop = () => request.abort();
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      finish();
    };
    request.open(target.method, target.url);
    for (const [name, value] of Object.entries(target.headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      clearTimeout(timer);
      timer = setTimeout(stall, STALL_MS);
      onProgress?.(event.loaded);
    };
    request.onload = () =>
      settle(() => {
        if (request.status >= 200 && request.status < 300) {
          resolve(request.getResponseHeader('ETag'));
        } else {
          reject(new UploadFailed());
        }
      });
    request.onerror = () => settle(() => reject(new UploadFailed()));
    // A stall is a failed transfer (tried again); the page's own abort is not.
    request.onabort = () => settle(() => reject(new UploadFailed(!stalled)));
    signal?.addEventListener('abort', stop, { once: true });
    request.send(body);
  });
}

/**
 * Sends a small file in one signed request: `start` asks the server for the request, `complete` hands the arrived file
 * to its module. A transfer that fails or is cancelled (`signal`) is aborted, so storage keeps nothing of it.
 */
export async function sendFile<T>(
  file: File,
  {
    start,
    complete,
    abort,
    onProgress,
    signal,
  }: {
    start: () => Promise<MediaResult<{ fileId: string; target: UploadTarget }>>;
    complete: (fileId: string) => Promise<MediaResult<T>>;
    abort: (fileId: string) => Promise<unknown>;
    onProgress: OnProgress;
    signal?: AbortSignal;
  },
): Promise<MediaResult<T>> {
  const started = await start().catch(() => null);
  if (!started) return { ok: false, notice: 'unexpected' };
  if (!started.ok) return started;
  try {
    await putBody(started.value.target, file, { onProgress, signal });
  } catch {
    await abort(started.value.fileId).catch(() => undefined);
    return { ok: false, notice: signal?.aborted ? 'cancelled' : 'uploadFailed' };
  }
  return (
    (await complete(started.value.fileId).catch(() => null)) ?? {
      ok: false,
      notice: 'unexpected',
    }
  );
}

/** Tries again after a lost connection or a stall: each part up to this many times. */
const PART_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Only a transfer that failed (or stalled) is tried again; a refusal of the server or the page's abort is final. */
export function retryable(error: unknown): boolean {
  return error instanceof UploadFailed && !error.aborted;
}

async function putPart(
  sign: () => Promise<UploadTarget>,
  body: Blob,
  options: { onProgress: OnProgress; signal?: AbortSignal },
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const etag = await putBody(await sign(), body, options);
      if (!etag) throw new UploadFailed();
      return etag;
    } catch (error) {
      if (!retryable(error) || attempt >= PART_ATTEMPTS) throw error;
      await wait(RETRY_DELAY_MS * attempt);
    }
  }
}

/**
 * Sends a file in the parts the server signs one by one (`signPart`), skipping the parts storage already has
 * (`stored`), and answers the parts to complete the upload with.
 */
export async function uploadInParts({
  file,
  stored,
  signPart,
  onProgress,
  signal,
}: {
  file: Blob;
  stored: readonly { partNumber: number; size: number; etag: string }[];
  signPart: (part: { partNumber: number; size: number }) => Promise<UploadTarget>;
  onProgress: OnProgress;
  signal?: AbortSignal;
}): Promise<{ partNumber: number; etag: string }[]> {
  const { done, todo } = partsToSend(file.size, stored);
  const parts = [...done];
  let sent = file.size - todo.reduce((sum, part) => sum + (part.end - part.start), 0);
  onProgress(sent);
  for (const part of todo) {
    const size = part.end - part.start;
    const etag = await putPart(
      () => signPart({ partNumber: part.partNumber, size }),
      file.slice(part.start, part.end),
      { onProgress: (loaded) => onProgress(sent + loaded), signal },
    );
    sent += size;
    onProgress(sent);
    parts.push({ partNumber: part.partNumber, etag });
  }
  return parts.sort((a, b) => a.partNumber - b.partNumber);
}

/**
 * Sends a video straight to Bunny with TUS through Uppy (loaded only when needed). The fingerprint includes the
 * video's id, so picking the same file again for the same video resumes where it stopped.
 */
export async function uploadWithTus({
  videoId,
  file,
  upload,
  onProgress,
  signal,
}: {
  videoId: string;
  file: File;
  upload: Extract<VideoUpload, { kind: 'tus' }>;
  onProgress: OnProgress;
  signal?: AbortSignal;
}): Promise<void> {
  const [{ default: Uppy }, { default: Tus }] = await Promise.all([
    import('@uppy/core'),
    import('@uppy/tus'),
  ]);
  const uppy = new Uppy({ id: `video-${videoId}`, autoProceed: false }).use(Tus, {
    endpoint: upload.endpoint,
    headers: upload.headers,
    allowedMetaFields: Object.keys(upload.metadata),
    removeFingerprintOnSuccess: true,
    retryDelays: [0, 3000, 10_000, 30_000],
  });
  const stop = () => uppy.cancelAll();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    uppy.addFile({ name: file.name, type: file.type, data: file, meta: upload.metadata });
    uppy.on('upload-progress', (_file, progress) => onProgress(progress.bytesUploaded));
    const result = await uppy.upload();
    if (signal?.aborted) throw new UploadFailed(true);
    if (!result || (result.failed ?? []).length > 0 || (result.successful ?? []).length === 0) {
      throw new UploadFailed();
    }
  } finally {
    signal?.removeEventListener('abort', stop);
    uppy.destroy();
  }
}

/**
 * A video's length read by the browser from the file (videos played from storage are not processed, so nobody else
 * measures them); undefined when the browser cannot tell.
 */
export function readDuration(file: File, timeoutMs = 10_000): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const finish = (seconds: number | undefined) => {
      clearTimeout(timer);
      video.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(seconds !== undefined && Number.isFinite(seconds) ? seconds : undefined);
    };
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    video.preload = 'metadata';
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(undefined);
    video.src = url;
  });
}
