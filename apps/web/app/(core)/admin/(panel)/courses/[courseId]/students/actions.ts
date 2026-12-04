'use server';

import { addStudentToCourse } from '@openeduro/app';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuth } from '../../../../../../../lib/auth';
import { getBus } from '../../../../../../../lib/bus';
import { calendarDay, endOfDay } from '../../../../../../../lib/calendar';
import { getOrm } from '../../../../../../../lib/db';
import {
  managedPlatform,
  platformProfile,
  platformTimeZone,
} from '../../../../../../../lib/platform';
import {
  addStudentErrors,
  STUDENT_ACCESSES,
  studentFailure,
  type StudentFailure,
} from '../../../../../../../lib/student-forms';

// The server action of mockup CourseStudents' dialog (PLAN 2.3a): it checks who asks and the shape of the input,
// validates with the dialog's own rules and calls `addStudentToCourse`, which makes the person a student of the
// platform and enrols them (ADR 0028). No business rules live here.

export type StudentActionResult = { ok: true } | { ok: false; failure: StudentFailure };

const ID = z.string();
const ADD_INPUT = z.object({
  email: z.string(),
  access: z.enum(STUDENT_ACCESSES),
  date: z.string(),
  welcome: z.boolean(),
});

const UNEXPECTED: StudentActionResult = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * "Dodaj": the email's person gets the course, with access without an end or through the chosen day in the platform's
 * time zone; the welcome email, when asked for, is sent by the worker.
 */
export async function addStudentAction(
  courseId: unknown,
  values: unknown,
): Promise<StudentActionResult> {
  const tenantId = await managedPlatform();
  const course = ID.safeParse(courseId);
  const input = ADD_INPUT.safeParse(values);
  if (!tenantId || !course.success || !input.success) return UNEXPECTED;
  const timeZone = platformTimeZone(await platformProfile(tenantId));
  const fields = addStudentErrors(input.data, calendarDay(new Date(), timeZone));
  if (Object.keys(fields).length > 0) return { ok: false, failure: { kind: 'fields', fields } };
  try {
    await addStudentToCourse(
      { auth: getAuth(), orm: await getOrm(), events: await getBus() },
      tenantId,
      {
        courseId: course.data,
        email: input.data.email.trim(),
        accessUntil: input.data.access === 'until' ? endOfDay(input.data.date, timeZone) : null,
        welcome: input.data.welcome,
      },
    );
  } catch (error) {
    const failure = studentFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('Adding a student failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
  revalidatePath(`/admin/courses/${course.data}/students`);
  return { ok: true };
}
