'use server';

import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { GRADES_SCHEMA, allowAttempt, gradeAttempt } from '@openeduro/quizzes';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../lib/platform';
import { quizRefusal } from '../../../../../../../lib/quiz-forms';

// The actions of mockup Grading (ADR 0055), for the platform's owners and admins.

export type GradingResult =
  { ok: true } | { ok: false; notice: 'not-found' | 'not-needed' | 'unexpected' };

const UNEXPECTED: GradingResult = { ok: false, notice: 'unexpected' };

async function inQuizzes(
  tenantId: string,
  work: (context: TenantContext) => Promise<void>,
): Promise<GradingResult> {
  try {
    await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const { refusal } = quizRefusal(error);
    if (refusal === 'not-found' || refusal === 'not-needed') return { ok: false, notice: refusal };
    console.error('A grading action failed:', error instanceof Error ? error.name : 'unknown');
    return UNEXPECTED;
  }
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

/** "Zapisz ocenę i powiadom": the grades of every open answer; the worker emails the student. */
export async function gradeAttemptAction(
  attemptId: unknown,
  grades: unknown,
): Promise<GradingResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(attemptId);
  const input = GRADES_SCHEMA.safeParse(grades);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const events = await getBus();
  return inQuizzes(tenantId, (context) =>
    gradeAttempt(context, events, { attemptId: id.data, grades: input.data }),
  );
}

/** "Daj dodatkowe podejście". */
export async function allowAttemptAction(attemptId: unknown): Promise<GradingResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(attemptId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inQuizzes(tenantId, (context) => allowAttempt(context, id.data));
}
