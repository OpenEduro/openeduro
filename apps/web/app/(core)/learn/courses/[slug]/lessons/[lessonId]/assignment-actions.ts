'use server';

import {
  WORK_FILE_SCHEMA,
  WORK_SCHEMA,
  completeWorkFile,
  removeWorkFile,
  signWorkFilePart,
  startWorkFile,
  submitWork,
} from '@openeduro/assignments';
import { withTenant } from '@openeduro/db';
import type { UploadTarget } from '@openeduro/files';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { refresh } from 'next/cache';
import { z } from 'zod';
import { workRefusal, type WorkRefusal } from '../../../../../../../lib/assignment-forms';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import { currentLearner, type Learner } from '../../../../../../../lib/learning';
import { getStorage, usage } from '../../../../../../../lib/media';

// The assignment's actions in the student area (ADR 0056). Who asks comes from the session; the assignments module
// checks that the work is theirs and that the lesson may be opened. The browser sends the file itself, in parts, with
// signed requests (ADR 0025). The team's previews hand nothing in.

const PLACE = z.object({ courseId: z.uuid(), lessonId: z.uuid() });
const OWN_FILE = z.object({ lessonId: z.uuid(), fileId: z.uuid() });
const PART = z.object({ partNumber: z.number().int(), size: z.number().int() });
const PARTS = z
  .array(z.object({ partNumber: z.number().int(), etag: z.string().max(200) }))
  .max(10_000);

export type WorkResult<T = null> = { ok: true; value: T } | { ok: false; refusal: WorkRefusal };

const UNEXPECTED: WorkResult<never> = { ok: false, refusal: 'unexpected' };

/** `work` answers a refusal its transaction must commit (a refused file, already deleted) instead of throwing it. */
async function forLearner<T>(
  work: (context: TenantContext, learner: Learner, events: EventBus) => Promise<WorkResult<T>>,
): Promise<WorkResult<T>> {
  const learner = await currentLearner();
  if (!learner || learner.preview) return { ok: false, refusal: 'not-available' };
  const events = await getBus();
  const tenantId = learner.area.platform.id;
  try {
    return await withTenant(await getOrm(), tenantId, (em) =>
      work({ em, tenantId }, learner, events),
    );
  } catch (error) {
    const refusal = workRefusal(error);
    if (refusal === 'unexpected') {
      console.error(
        'An assignment action failed:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return { ok: false, refusal };
  }
}

/** The page with the change, in the action's own answer, so nothing old flashes. */
function shown(result: WorkResult): WorkResult {
  if (result.ok) refresh();
  return result;
}

const done: WorkResult = { ok: true, value: null };

/** A picked file or a recording starts on its way; it replaces the one there was. */
export async function startWorkFileAction(
  place: unknown,
  file: unknown,
): Promise<WorkResult<string>> {
  const where = PLACE.safeParse(place);
  const picked = WORK_FILE_SCHEMA.safeParse(file);
  if (!where.success || !picked.success) return UNEXPECTED;
  return forLearner(async (context, learner, events) => ({
    ok: true,
    value: await startWorkFile(
      context,
      { storage: getStorage(), usage, events },
      {
        ...where.data,
        ...picked.data,
        userId: learner.user.id,
        timeZone: learner.area.timeZone,
      },
    ),
  }));
}

/** Signs one part of the file, for its fixed size. */
export async function signWorkFilePartAction(
  own: unknown,
  part: unknown,
): Promise<WorkResult<UploadTarget>> {
  const file = OWN_FILE.safeParse(own);
  const input = PART.safeParse(part);
  if (!file.success || !input.success) return UNEXPECTED;
  return forLearner(async (context, learner) => ({
    ok: true,
    value: await signWorkFilePart(context, getStorage(), {
      ...file.data,
      userId: learner.user.id,
      part: input.data,
    }),
  }));
}

/** All parts arrived: the file waits to be handed in. */
export async function completeWorkFileAction(own: unknown, parts: unknown): Promise<WorkResult> {
  const file = OWN_FILE.safeParse(own);
  const input = PARTS.safeParse(parts);
  if (!file.success || !input.success) return UNEXPECTED;
  return shown(
    await forLearner(async (context, learner) => {
      const completed = await completeWorkFile(context, getStorage(), {
        ...file.data,
        userId: learner.user.id,
        parts: input.data,
      });
      return completed.ok ? done : { ok: false, refusal: 'invalid-file' };
    }),
  );
}

/** "Usuń" next to the file, and a transfer that failed or was cancelled. */
export async function removeWorkFileAction(own: unknown): Promise<WorkResult> {
  const file = OWN_FILE.safeParse(own);
  if (!file.success) return UNEXPECTED;
  return shown(
    await forLearner(async (context, learner, events) => {
      await removeWorkFile(context, events, { ...file.data, userId: learner.user.id });
      return done;
    }),
  );
}

/** "Oddaj zadanie". */
export async function submitWorkAction(place: unknown, work: unknown): Promise<WorkResult> {
  const where = PLACE.safeParse(place);
  const input = WORK_SCHEMA.safeParse(work);
  if (!where.success || !input.success) return UNEXPECTED;
  return shown(
    await forLearner(async (context, learner, events) => {
      await submitWork(context, events, {
        ...where.data,
        ...input.data,
        userId: learner.user.id,
        timeZone: learner.area.timeZone,
      });
      return done;
    }),
  );
}
