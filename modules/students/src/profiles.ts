import { raw, type InferEntity } from '@mikro-orm/core';
import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { StudentImportRow, StudentProfile } from './entity';
import { StudentError } from './errors';
import { NOTE_MAX, TAG, TAGS_MAX, mergeTags } from './rules';

/** What the creator records about a student. */
export interface StudentNotes {
  tags: string[];
  note: string;
}

export const TAGS_SCHEMA = z.array(z.string().regex(TAG)).max(TAGS_MAX);
const PROFILE_SCHEMA = z.object({
  userId: z.uuid(),
  tags: TAGS_SCHEMA,
  note: z.string().trim().max(NOTE_MAX),
});
export type StudentProfileInput = z.input<typeof PROFILE_SCHEMA>;

type ProfileRow = InferEntity<typeof StudentProfile>;
const notesOf = (row: ProfileRow): StudentNotes => ({ tags: [...row.tags], note: row.note });

/** Changes of one student's tags and note run one after another until their transactions end. */
async function lockedProfile({ em, tenantId }: TenantContext, userId: string) {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `student-profile:${tenantId}:${userId}`,
  ]);
  return (
    (await em.findOne(StudentProfile, { userId })) ??
    em.create(StudentProfile, { tenantId, userId, tags: [], note: '' })
  );
}

/** Saves a student's tags and private note. The caller makes sure the person is a student of the platform. */
export async function saveStudentProfile(
  context: TenantContext,
  input: StudentProfileInput,
): Promise<void> {
  const { userId, tags, note } = PROFILE_SCHEMA.parse(input);
  const profile = await lockedProfile(context, userId);
  profile.tags = [...new Set(tags)];
  profile.note = note;
  await context.em.flush();
}

/** Adds tags to a student's own; more than TAGS_MAX together is `too-many-tags`. */
export async function addStudentTags(
  context: TenantContext,
  userId: string,
  added: readonly string[],
): Promise<void> {
  const tags = TAGS_SCHEMA.parse(added);
  if (tags.length === 0) return;
  const profile = await lockedProfile(context, z.uuid().parse(userId));
  const merged = mergeTags(profile.tags, tags);
  if (!merged) throw new StudentError('too-many-tags');
  profile.tags = merged;
  await context.em.flush();
}

/** The tags and notes of these students; those without any are left out. */
export async function studentProfiles(
  { em }: TenantContext,
  userIds: readonly string[],
): Promise<Map<string, StudentNotes>> {
  if (userIds.length === 0) return new Map();
  const rows = await em.find(StudentProfile, { userId: { $in: [...userIds] } });
  return new Map(rows.map((row) => [row.userId, notesOf(row)]));
}

/** Every student with a tag that contains `query`, whatever its case. */
export async function studentIdsByTag({ em }: TenantContext, query: string): Promise<string[]> {
  const text = query.normalize('NFC').trim().toLowerCase();
  // Only what a tag can hold: the text of the JSON list is then matched by its tags alone, and nothing is a pattern.
  if (!TAG.test(text)) return [];
  const rows = await em.find(
    StudentProfile,
    { [raw('tags::text')]: { $like: `%${text}%` } },
    { fields: ['userId'], orderBy: { userId: 'asc' } },
  );
  return rows.map((row) => row.userId);
}

/** Every student's tags and note, for the data export (ADR 0015). */
export async function exportStudentProfiles({
  em,
}: TenantContext): Promise<({ userId: string } & StudentNotes)[]> {
  const rows = await em.find(StudentProfile, {}, { orderBy: { userId: 'asc' } });
  return rows.map((row) => ({ userId: row.userId, ...notesOf(row) }));
}

/** Deletes the tags, the note and the import rows of a student who deletes their account (ADR 0041). */
export async function deleteStudentRecords(
  { em }: TenantContext,
  { userId, email }: { userId: string; email: string },
): Promise<void> {
  await em.nativeDelete(StudentProfile, { userId: z.uuid().parse(userId) });
  await em.nativeDelete(StudentImportRow, {
    [raw('lower(email)')]: email.trim().toLowerCase(),
  });
}
