'use server';

import {
  addStudent,
  endStudentAccess,
  grantStudentAccess,
  type StudentPanelServices,
} from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import {
  IMPORT_ROWS_MAX,
  closeImport,
  parseTags,
  saveStudentProfile,
  startImport,
} from '@openeduro/students';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { accessOptions } from '../../../../../lib/access-options';
import { getAuth } from '../../../../../lib/auth';
import { getBus } from '../../../../../lib/bus';
import { takeClaim } from '../../../../../lib/claim-limit';
import { getOrm } from '../../../../../lib/db';
import {
  PEOPLE_PATH,
  addPersonErrors,
  notesErrors,
  parseTarget,
  personFailure,
  readStudentFile,
  type PersonFailure,
} from '../../../../../lib/people';
import { managedPlatform } from '../../../../../lib/platform';

// The server actions of the students screens (ADR 0038): they check who asks (owners and admins) and the shape of the
// input, and call `@openeduro/app` or the students module. No business rules live here.

export type PersonActionResult = { ok: true } | { ok: false; failure: PersonFailure };

const UNEXPECTED: PersonActionResult = { ok: false, failure: { notice: 'unexpected' } };
const TOO_MANY: PersonActionResult = { ok: false, failure: { notice: 'tooMany' } };

/**
 * People added and accesses given by hand per platform per hour, together with the products' buyers screen: each may
 * make an account and send an email, so a taken-over admin account cannot mass-mail. Counted per web process.
 */
const GRANTS_PER_HOUR = 50;
const IMPORTS_PER_HOUR = 10;
/** People an import may email per platform per hour: one full file, so the emails of several never pile up. */
const IMPORT_EMAILS_PER_HOUR = IMPORT_ROWS_MAX;
const mayGrant = (tenantId: string) => takeClaim(`grant:${tenantId}`, Date.now(), GRANTS_PER_HOUR);

const TEXT = z.string().max(2_000);
const ADD = z.object({
  name: TEXT,
  email: TEXT,
  target: TEXT,
  tags: TEXT,
  notify: z.boolean(),
  consent: z.boolean(),
});
const USER_ID = z.uuid();
const GRANT = z.object({ target: TEXT, notify: z.boolean() });
const NOTES = z.object({ tags: TEXT, note: z.string().max(10_000) });
const IMPORT = z.object({
  file: z.instanceof(File),
  target: TEXT,
  welcome: z.enum(['true', 'false']),
  consent: z.literal('true'),
});

const services = async (): Promise<StudentPanelServices> => ({
  auth: getAuth(),
  orm: await getOrm(),
  events: await getBus(),
});

function failed(error: unknown, action: string): PersonActionResult {
  const failure = personFailure(error);
  if ('notice' in failure && failure.notice === 'unexpected') {
    console.error(`${action} failed:`, error instanceof Error ? error.name : 'unknown');
  }
  return { ok: false, failure };
}

const tagsOf = (text: string): string[] => {
  const parsed = parseTags(text);
  return 'tags' in parsed ? parsed.tags : [];
};

/** "Dodaj" of the dialog "Dodaj kursanta". */
export async function addStudentAction(values: unknown): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  const input = ADD.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  const { name, email, target, tags, notify } = input.data;
  if (Object.keys(addPersonErrors(input.data)).length > 0) return UNEXPECTED;
  const item = parseTarget(target);
  if (target && !item) return UNEXPECTED;
  if (!mayGrant(tenantId)) return TOO_MANY;
  try {
    await addStudent(await services(), tenantId, {
      email: email.trim(),
      name: name.trim(),
      tags: tagsOf(tags),
      target: item,
      notify,
    });
  } catch (error) {
    const result = failed(error, 'Adding a student');
    // The person is on the list by then, without the access.
    if (!result.ok && 'field' in result.failure && result.failure.error === 'courseFull') {
      revalidatePath(PEOPLE_PATH, 'layout');
      return { ok: false, failure: { field: 'target', error: 'courseFullAdded' } };
    }
    return result;
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}

/** "Przyznaj": the student gets a course or product, with no order or invoice. */
export async function grantAccessAction(
  userId: unknown,
  values: unknown,
): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  const user = USER_ID.safeParse(userId);
  const input = GRANT.safeParse(values);
  const target = input.success ? parseTarget(input.data.target) : null;
  if (!tenantId || !user.success || !input.success || !target) return UNEXPECTED;
  if (!mayGrant(tenantId)) return TOO_MANY;
  try {
    await grantStudentAccess(await services(), tenantId, {
      userId: user.data,
      target,
      notify: input.data.notify,
    });
  } catch (error) {
    return failed(error, 'Granting access');
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}

/** "Odbierz" after its confirmation: access given by hand or for free ends now. */
export async function endAccessAction(
  userId: unknown,
  target: unknown,
): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  const user = USER_ID.safeParse(userId);
  const item = typeof target === 'string' ? parseTarget(target) : null;
  if (!tenantId || !user.success || !item) return UNEXPECTED;
  try {
    const events = await getBus();
    await withTenant(await getOrm(), tenantId, (em) =>
      endStudentAccess({ em, tenantId }, events, { userId: user.data, target: item }),
    );
  } catch (error) {
    return failed(error, 'Ending access');
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}

/** "Zapisz zmiany" of "Tagi i notatka". */
export async function saveNotesAction(
  userId: unknown,
  values: unknown,
): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  const user = USER_ID.safeParse(userId);
  const input = NOTES.safeParse(values);
  if (!tenantId || !user.success || !input.success) return UNEXPECTED;
  if (Object.keys(notesErrors(input.data)).length > 0) return UNEXPECTED;
  if (!(await getAuth().studentOf(tenantId, user.data))) {
    return { ok: false, failure: { notice: 'notFound' } };
  }
  try {
    await withTenant(await getOrm(), tenantId, (em) =>
      saveStudentProfile(
        { em, tenantId },
        { userId: user.data, tags: tagsOf(input.data.tags), note: input.data.note },
      ),
    );
  } catch (error) {
    return failed(error, "Saving a student's notes");
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}

/** "Importuj": the file is read again here, whatever the preview showed; the worker does the rest. */
export async function startImportAction(form: unknown): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  const input = IMPORT.safeParse(form instanceof FormData ? Object.fromEntries(form) : null);
  if (!tenantId || !input.success) return UNEXPECTED;
  const parsed = await readStudentFile(input.data.file);
  if ('error' in parsed || parsed.rows.length === 0) return UNEXPECTED;
  const target = parseTarget(input.data.target);
  if (input.data.target && !target) return UNEXPECTED;
  const option = target
    ? (await accessOptions(tenantId)).find(
        (each) => each.kind === target.kind && each.id === target.refId,
      )
    : undefined;
  if (target && !option) return { ok: false, failure: { field: 'target', error: 'itemGone' } };
  if (!takeClaim(`student-import:${tenantId}`, Date.now(), IMPORTS_PER_HOUR)) return TOO_MANY;
  if (
    input.data.welcome === 'true' &&
    target &&
    !takeClaim(
      `student-import-email:${tenantId}`,
      Date.now(),
      IMPORT_EMAILS_PER_HOUR,
      parsed.rows.length,
    )
  ) {
    return { ok: false, failure: { notice: 'tooManyEmails' } };
  }
  try {
    const events = await getBus();
    await withTenant(await getOrm(), tenantId, (em) =>
      startImport({ em, tenantId }, events, {
        rows: parsed.rows,
        target: target && option ? { ...target, title: option.title } : null,
        welcome: input.data.welcome === 'true',
      }),
    );
  } catch (error) {
    return failed(error, 'Starting an import');
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}

/** "Zamknij raport": the import goes with the rows it kept. */
export async function closeImportAction(): Promise<PersonActionResult> {
  const tenantId = await managedPlatform();
  if (!tenantId) return UNEXPECTED;
  try {
    await withTenant(await getOrm(), tenantId, (em) => closeImport({ em, tenantId }));
  } catch (error) {
    return failed(error, 'Closing an import');
  }
  revalidatePath(PEOPLE_PATH, 'layout');
  return { ok: true };
}
