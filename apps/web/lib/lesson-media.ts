import type { LessonMedia } from '@openeduro/courses';
import { fileUrl, getFile } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import {
  VideoError,
  getVideo,
  getVideoSettings,
  videoPlayback,
  type VideoPlayback,
} from '@openeduro/video';
import type { LessonMediaView, LessonVideoView, StoredFileView } from './media-forms';
import { getStorage, getVideoDeps } from './media';

/** An audio preview lives as long as a video's playback link; files to download get the default quarter hour. */
const AUDIO_URL_SECONDS = 6 * 60 * 60;

async function storedFile(
  context: TenantContext,
  id: string,
  expiresInSeconds?: number,
): Promise<StoredFileView | null> {
  const file = await getFile(context, id);
  if (file?.status !== 'ready') return null;
  const url = await fileUrl(context, getStorage(), id, { expiresInSeconds });
  return { id: file.id, name: file.name, size: file.size, url };
}

/** A ready video's player; none when its provider cannot play it now (e.g. its Bunny library was removed). */
async function playbackOf(context: TenantContext, id: string): Promise<VideoPlayback | null> {
  try {
    return await videoPlayback(context, getVideoDeps(), id);
  } catch (error) {
    if (error instanceof VideoError) return null;
    throw error;
  }
}

async function lessonVideo(context: TenantContext, id: string): Promise<LessonVideoView | null> {
  const video = await getVideo(context, id);
  if (!video) return null;
  return {
    id: video.id,
    provider: video.provider,
    name: video.name,
    size: video.size,
    status: video.status,
    durationSeconds: video.durationSeconds,
    resolutions: video.resolutions,
    failure: video.failure,
    playback: video.status === 'ready' ? await playbackOf(context, id) : null,
  };
}

/**
 * The lesson's video, audio and files with signed, short-lived links (invariant 11), read in the page's tenant
 * transaction: for the lesson editor (PLAN 2.2) and for the lesson in the student area once it may be opened (PLAN 2.3b).
 */
export async function lessonMediaView(
  context: TenantContext,
  media: LessonMedia,
): Promise<LessonMediaView> {
  // One after another: the queries share the transaction's connection.
  const files: StoredFileView[] = [];
  for (const id of media.fileIds) {
    const file = await storedFile(context, id);
    if (file) files.push(file);
  }
  return {
    provider: (await getVideoSettings(context)).provider,
    video: media.videoId ? await lessonVideo(context, media.videoId) : null,
    audio: media.audioFileId
      ? await storedFile(context, media.audioFileId, AUDIO_URL_SECONDS)
      : null,
    files,
  };
}
