import { getLesson } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { EnrolmentError, recordWatch } from '@openeduro/enrolments';
import { getVideo, recordStoragePlayback } from '@openeduro/video';
import { z } from 'zod';
import { getBus } from './bus';
import { getOrm } from './db';
import { currentLearner } from './learning';

// A player's report in the student area (ADR 0029), from the lesson's server action or, when the page is left, from
// the beacon's route handler (`/learn/api/watch`). Who reports, the platform, its time zone and the video's length come
// from the session, the request's address and the modules, never from the report.

/** Ids from the page: anything longer names nothing. */
const id = z.string().min(1).max(64);

export const WATCH_REPORT_SCHEMA = z.object({
  courseId: id,
  lessonId: id,
  positionSeconds: z.number().finite().min(0),
  deltaSeconds: z.number().finite().min(0),
});
export type WatchReportInput = z.input<typeof WATCH_REPORT_SCHEMA>;

export interface WatchView {
  watchedPercent: number;
  completed: boolean;
  /** Within 5 s of the last saved report, nothing was saved: the player sends its seconds again later. */
  skipped: boolean;
}

/**
 * Records the seconds played since the last report and where the player is. The enrolments module counts them within
 * real time; the seconds it counted are the storage's watch time (Bunny counts its own). A preview records nothing;
 * null when nothing was recorded.
 */
export async function reportWatch(input: unknown): Promise<WatchView | null> {
  const parsed = WATCH_REPORT_SCHEMA.safeParse(input);
  if (!parsed.success) return null;
  const { courseId, lessonId, positionSeconds, deltaSeconds } = parsed.data;
  const learner = await currentLearner();
  if (!learner || learner.preview) return null;
  const tenantId = learner.area.platform.id;
  const events = await getBus();
  try {
    return await withTenant(await getOrm(), tenantId, async (em) => {
      const context = { em, tenantId };
      const lesson = await getLesson(context, lessonId);
      if (!lesson || lesson.courseId !== courseId || !lesson.videoId) return null;
      const video = await getVideo(context, lesson.videoId);
      if (!video?.durationSeconds) return null;
      const result = await recordWatch(context, events, {
        userId: learner.user.id,
        courseId,
        lessonId,
        timeZone: learner.area.timeZone,
        positionSeconds,
        deltaSeconds,
        durationSeconds: video.durationSeconds,
      });
      if (video.provider === 'storage' && result.countedSeconds > 0) {
        await recordStoragePlayback(context, { videoId: video.id, seconds: result.countedSeconds });
      }
      return {
        watchedPercent: result.watchedPercent,
        completed: result.completed,
        skipped: result.skipped === true,
      };
    });
  } catch (error) {
    if (error instanceof EnrolmentError) return null;
    throw error;
  }
}
