import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/** A video was discarded; the video module deletes it from its provider in the background. */
export const videoDiscarded = defineEvent('video.video-discarded', z.object({ videoId: z.uuid() }));
