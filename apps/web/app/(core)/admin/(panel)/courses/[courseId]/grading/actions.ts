'use server';

import { GRADE_SCHEMA, allowSubmission, gradeSubmission } from '@openeduro/assignments';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { GRADES_SCHEMA, allowAttempt, gradeAttempt } from '@openeduro/quizzes';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { workRefusal } from '../../../../../../../lib/assignment-forms';
import { getBus } from '../../../../../../../lib/bus';
import { getOrm } from '../../../../../../../lib/db';
import { managedPlatform } from '../../../../../../../lib/platform';
import { quizRefusal } from '../../../../../../../lib/quiz-forms';

// The actions of mockup Grading (quizzes: ADR 0055, assignments: ADR 0056), for the platform's owners and admins.

/** Refusals with their own text; anything else is `unexpected`. */
const NOTICES = ['not-found', 'not-needed', 'superseded', 'passed'] as const;
export type GradingNotice = (typeof NOTICES)[number] | 'unexpected';
export type GradingResult = { ok: true } | { ok: false; notice: GradingNotice };

const UNEXPECTED: GradingResult = { ok: false, notice: 'unexpected' };

async function inGrading(
  tenantId: string,
  refusalOf: (error: unknown) => string,
  work: (context: TenantContext) => Promise<void>,
): Promise<GradingResult> {
  try {
    await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
  } catch (error) {
    const refusal = refusalOf(error);
    const notice = NOTICES.find((each) => each === refusal);
    if (notice) return { ok: false, notice };
    console.error('A grading action failed:', error instanceof Error ? error.name : 'unknown');
    return UNEXPECTED;
  }
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

const ofQuiz = (error: unknown) => quizRefusal(error).refusal;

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
  return inGrading(tenantId, ofQuiz, (context) =>
    gradeAttempt(context, events, { attemptId: id.data, grades: input.data }),
  );
}

/** "Daj dodatkowe podejście". */
export async function allowAttemptAction(attemptId: unknown): Promise<GradingResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(attemptId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inGrading(tenantId, ofQuiz, (context) => allowAttempt(context, id.data));
}

/** "Zapisz ocenę i powiadom" for an assignment: the points, which decide, and the comment. */
export async function gradeWorkAction(
  submissionId: unknown,
  grade: unknown,
): Promise<GradingResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(submissionId);
  const input = GRADE_SCHEMA.safeParse(grade);
  if (!tenantId || !id.success || !input.success) return UNEXPECTED;
  const events = await getBus();
  return inGrading(tenantId, workRefusal, (context) =>
    gradeSubmission(context, events, { submissionId: id.data, ...input.data }),
  );
}

/** "Daj dodatkowe podejście" for an assignment. */
export async function allowWorkAction(submissionId: unknown): Promise<GradingResult> {
  const tenantId = await managedPlatform();
  const id = z.uuid().safeParse(submissionId);
  if (!tenantId || !id.success) return UNEXPECTED;
  return inGrading(tenantId, workRefusal, (context) => allowSubmission(context, id.data));
}
