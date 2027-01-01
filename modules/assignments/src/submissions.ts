import type { InferEntity } from '@mikro-orm/core';
import { getCourse } from '@openeduro/courses';
import {
  EnrolmentError,
  addDays,
  calendarDateIn,
  lessonOpenedOn,
  passLesson,
  workOnLesson,
} from '@openeduro/enrolments';
import {
  completeUpload,
  deleteFile,
  discardFile,
  getFile,
  signUploadPart,
  startUpload,
  type CompletedUpload,
  type FileStorage,
  type UploadTarget,
} from '@openeduro/files';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import { z } from 'zod';
import { assignmentLessons, settingsOf, type AssignmentRow } from './assignments';
import { Assignment, AssignmentAllowance, Submission } from './entity';
import { AssignmentError, isId } from './errors';
import { submissionGraded, submissionSent, uploadStale } from './events';
import {
  COMMENT_MIN_LENGTH,
  UNFINISHED_UPLOAD_HOURS,
  UPLOADS_PER_HOUR,
  dueOn,
  fileRefusal,
  passes,
  type AssignmentSettings,
  type FileKind,
} from './rules';
import {
  GRADE_SCHEMA,
  PLACE_SCHEMA,
  WORK_FILE_SCHEMA,
  WORK_SCHEMA,
  type GradeInput,
  type PlaceInput,
  type WorkFileInput,
  type WorkInput,
} from './schemas';

// A student's work for an assignment and its grades (ADR 0056). Whatever changes them holds the student's lock on that
// assignment, so a file, a sent form and a grade come one after another.

type SubmissionRow = InferEntity<typeof Submission>;

const HOUR_MS = 3_600_000;

/** What happened to sent work. */
export type WorkStatus = 'waiting' | 'passed' | 'returned';
export type SubmissionStatus = 'draft' | WorkStatus;

interface Owner {
  lessonId: string;
  userId: string;
}

async function lockStudent(
  { em, tenantId }: TenantContext,
  { lessonId, userId }: Owner,
): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `assignments:${tenantId}:${lessonId}:${userId}`,
  ]);
}

/** The work, read again under its student's lock. */
async function holdSubmission(
  context: TenantContext,
  submissionId: string,
): Promise<SubmissionRow | null> {
  if (!isId(submissionId)) return null;
  const found = await context.em.findOne(Submission, { id: submissionId });
  if (!found) return null;
  await lockStudent(context, found);
  return context.em.findOne(Submission, { id: submissionId }, { refresh: true });
}

/** All of a student's work for an assignment, the newest first. */
const workOf = ({ em }: TenantContext, { lessonId, userId }: Owner): Promise<SubmissionRow[]> =>
  em.find(Submission, { lessonId, userId }, { orderBy: { number: 'desc' }, refresh: true });

const isSent = ({ status }: { status: string }) => status !== 'draft';

/** How many attempts the student has left after the work they sent. */
async function attemptsLeft(
  { em }: TenantContext,
  allowed: number,
  { lessonId, userId }: Owner,
  used: number,
): Promise<number> {
  const extra = await em.findOne(AssignmentAllowance, { lessonId, userId }, { refresh: true });
  return Math.max(0, allowed + (extra?.attempts ?? 0) - used);
}

// ---- The student -----------------------------------------------------------------------------------------------

/** A file of the work; the caller signs its link. */
export interface WorkFile {
  id: string;
  name: string;
  size: number;
  kind: FileKind;
}

/** Work that was sent. */
export interface SentWork {
  id: string;
  number: number;
  status: WorkStatus;
  file: WorkFile | null;
  text: string;
  message: string;
  /** Null until graded. */
  score: number | null;
  points: number;
  pass: number;
  comment: string;
  late: boolean;
  sentAt: Date;
}

export interface StudentAssignment {
  /** Null while the creator has not written it. */
  settings: Omit<AssignmentSettings, 'notify' | 'dueDays'> | null;
  dueOn: string | null;
  attemptsLeft: number;
  /** A file that arrived and waits to be handed in. */
  file: WorkFile | null;
  /** What was sent, the newest first. */
  sent: SentWork[];
  /** Why no work can be sent now; null when it can. */
  refusal: 'passed' | 'waiting' | 'no-attempts' | 'not-available' | null;
}

async function fileOf(context: TenantContext, row: SubmissionRow): Promise<WorkFile | null> {
  const file = row.fileId ? await getFile(context, row.fileId) : null;
  if (file?.status !== 'ready') return null;
  return {
    id: file.id,
    name: file.name,
    size: file.size,
    kind: (row.fileKind ?? 'file') as FileKind,
  };
}

const sentView = async (context: TenantContext, row: SubmissionRow): Promise<SentWork> => ({
  id: row.id,
  number: row.number,
  status: row.status as WorkStatus,
  file: await fileOf(context, row),
  text: row.text,
  message: row.message,
  score: row.score ?? null,
  points: row.points,
  pass: row.pass,
  comment: row.comment,
  late: row.late,
  sentAt: row.sentAt ?? row.startedAt,
});

/** One after another: they share the transaction's connection. */
async function sentViews(
  context: TenantContext,
  rows: readonly SubmissionRow[],
): Promise<SentWork[]> {
  const views: SentWork[] = [];
  for (const row of rows) views.push(await sentView(context, row));
  return views;
}

/** The student's last day to be in time; null without one, or when the assignment is not open to them. */
async function dueFor(
  context: TenantContext,
  row: AssignmentRow,
  place: z.output<typeof PLACE_SCHEMA>,
): Promise<string | null> {
  const days = row.dueDays ?? null;
  const openedOn = days === null ? null : await lessonOpenedOn(context, place);
  if (!openedOn) return null;
  return dueOn(days, openedOn, calendarDateIn(row.createdAt, place.timeZone), addDays);
}

/**
 * What the student sees of an assignment. The caller checks first that they may open it (enrolments'
 * `lessonAvailability`) and takes `userId` from the session.
 */
export async function studentAssignment(
  context: TenantContext,
  input: PlaceInput,
): Promise<StudentAssignment> {
  const place = PLACE_SCHEMA.parse(input);
  const row = await context.em.findOne(Assignment, { lessonId: place.lessonId });
  const rows = await workOf(context, place);
  const sent = rows.filter(isSent);
  const draft = rows.find((each) => !isSent(each));
  const left = row ? await attemptsLeft(context, row.attempts, place, sent.length) : 0;
  const settings = row && settingsOf(row);
  return {
    settings: settings && {
      instructions: settings.instructions,
      forms: settings.forms,
      formats: settings.formats,
      megabytes: settings.megabytes,
      points: settings.points,
      pass: settings.pass,
      attempts: settings.attempts,
    },
    dueOn: row ? await dueFor(context, row, place) : null,
    attemptsLeft: left,
    file: draft ? await fileOf(context, draft) : null,
    sent: await sentViews(context, sent),
    refusal: refusalOf(row, sent, left),
  };
}

function refusalOf(
  row: AssignmentRow | null,
  sent: readonly SubmissionRow[],
  left: number,
): StudentAssignment['refusal'] {
  if (sent.some(({ status }) => status === 'passed')) return 'passed';
  if (sent.some(({ status }) => status === 'waiting')) return 'waiting';
  if (!row) return 'not-available';
  return left === 0 ? 'no-attempts' : null;
}

/** The enrolments' refusal in this module's words. */
function notAvailable(error: unknown): never {
  throw error instanceof EnrolmentError ? new AssignmentError('not-available') : error;
}

/**
 * The student's work in progress, under their lock, created when there is none: only for somebody who may open the
 * lesson and send work now. It also leads "Kontynuuj" here.
 */
async function workInProgress(
  context: TenantContext,
  place: z.output<typeof PLACE_SCHEMA>,
  now: Date,
): Promise<{ assignment: AssignmentRow; draft: SubmissionRow }> {
  const { em, tenantId } = context;
  const { userId, courseId, lessonId } = place;
  await lockStudent(context, place);
  await workOnLesson(context, { ...place, now }).catch(notAvailable);
  const assignment = await em.findOne(Assignment, { lessonId });
  const rows = await workOf(context, place);
  const sent = rows.filter(isSent);
  const left = assignment
    ? await attemptsLeft(context, assignment.attempts, place, sent.length)
    : 0;
  const refusal = refusalOf(assignment, sent, left);
  if (refusal || !assignment) throw new AssignmentError(refusal ?? 'not-available');
  const draft =
    rows.find((each) => !isSent(each)) ??
    em.create(Submission, {
      tenantId,
      courseId,
      lessonId,
      userId,
      number: (rows[0]?.number ?? 0) + 1,
      status: 'draft',
      fileId: null,
      fileKind: null,
      text: '',
      message: '',
      points: assignment.points,
      pass: assignment.pass,
      dueOn: null,
      late: false,
      score: null,
      comment: '',
      uploads: 0,
      uploadsSince: null,
      startedAt: now,
      sentAt: null,
      gradedAt: null,
    });
  return { assignment, draft };
}

/** Takes the file off the work and deletes it in the background. */
async function dropFile(
  context: TenantContext,
  events: EventBus,
  draft: SubmissionRow,
): Promise<void> {
  const { fileId } = draft;
  draft.fileId = null;
  draft.fileKind = null;
  if (fileId && (await getFile(context, fileId))) await discardFile(context, events, fileId);
}

/**
 * Starts sending a file or a recording, which replaces the one there was; the browser then asks for each part. The
 * files module checks the type and size again, and the usage gate counts the bytes (ADR 0018).
 */
export async function startWorkFile(
  context: TenantContext,
  { storage, usage, events }: { storage: FileStorage; usage: UsageGate; events: EventBus },
  input: PlaceInput & WorkFileInput,
): Promise<string> {
  const { now = new Date(), ...place } = PLACE_SCHEMA.parse(input);
  const file = WORK_FILE_SCHEMA.parse(input);
  const { assignment, draft } = await workInProgress(context, place, now);
  const refusal = fileRefusal(settingsOf(assignment), file);
  if (refusal) throw new AssignmentError(refusal);
  const since = draft.uploadsSince ?? null;
  if (!since || since.getTime() <= now.getTime() - HOUR_MS) {
    draft.uploadsSince = now;
    draft.uploads = 0;
  }
  if (draft.uploads >= UPLOADS_PER_HOUR) throw new AssignmentError('too-many');
  draft.uploads += 1;
  await dropFile(context, events, draft);
  const { name, size, kind } = file;
  const plan = await startUpload(context, storage, usage, { purpose: 'submission', name, size });
  draft.fileId = plan.fileId;
  draft.fileKind = kind;
  await context.em.flush();
  await events.emit(
    context,
    uploadStale,
    { submissionId: draft.id, fileId: plan.fileId },
    { startAfter: new Date(now.getTime() + UNFINISHED_UPLOAD_HOURS * HOUR_MS) },
  );
  return plan.fileId;
}

const FILE_SCHEMA = z.object({ userId: z.uuid(), lessonId: z.uuid(), fileId: z.uuid() });
export type OwnFileInput = z.input<typeof FILE_SCHEMA>;

/** The student's work in progress that this file belongs to, under their lock: no other file is reached here. */
async function draftWithFile(
  context: TenantContext,
  input: OwnFileInput,
): Promise<{ draft: SubmissionRow; fileId: string }> {
  const { fileId, ...owner } = FILE_SCHEMA.parse(input);
  await lockStudent(context, owner);
  const draft = (await workOf(context, owner)).find((each) => !isSent(each));
  if (draft?.fileId !== fileId) throw new AssignmentError('not-found');
  return { draft, fileId };
}

/** Signs one part of the file on its way, for its fixed size. */
export async function signWorkFilePart(
  context: TenantContext,
  storage: FileStorage,
  input: OwnFileInput & { part: { partNumber: number; size: number } },
): Promise<UploadTarget> {
  const { fileId } = await draftWithFile(context, input);
  return signUploadPart(context, storage, fileId, input.part);
}

/** All parts arrived. A refused file is deleted and answered, so the caller's transaction must commit. */
export async function completeWorkFile(
  context: TenantContext,
  storage: FileStorage,
  input: OwnFileInput & { parts: readonly { partNumber: number; etag: string }[] },
): Promise<CompletedUpload> {
  const { draft, fileId } = await draftWithFile(context, input);
  const completed = await completeUpload(context, storage, fileId, input.parts);
  if (!completed.ok) {
    draft.fileId = null;
    draft.fileKind = null;
    await context.em.flush();
  }
  return completed;
}

/** "Usuń" next to the file, and a transfer that failed or was cancelled. A file already replaced is left alone. */
export async function removeWorkFile(
  context: TenantContext,
  events: EventBus,
  input: OwnFileInput,
): Promise<void> {
  const { draft } = await draftWithFile(context, input);
  await dropFile(context, events, draft);
  await context.em.flush();
}

/** The job of `uploadStale`: a file that never arrived whole is deleted; one that did, or was replaced, is not. */
export async function dropStaleUpload(
  context: TenantContext,
  storage: FileStorage,
  { submissionId, fileId }: { submissionId: string; fileId: string },
): Promise<void> {
  const draft = await holdSubmission(context, submissionId);
  if (draft?.fileId !== fileId) return;
  if ((await getFile(context, fileId))?.status !== 'pending') return;
  draft.fileId = null;
  draft.fileKind = null;
  await deleteFile(context, storage, fileId);
  await context.em.flush();
}

/** "Oddaj zadanie": the file that arrived, the text, or both, with the points and threshold of this moment. */
export async function submitWork(
  context: TenantContext,
  events: EventBus,
  input: PlaceInput & WorkInput,
): Promise<void> {
  const { now = new Date(), ...place } = PLACE_SCHEMA.parse(input);
  const { text, message } = WORK_SCHEMA.parse(input);
  const { assignment, draft } = await workInProgress(context, place, now);
  const answer = assignment.forms.includes('text') ? text : '';
  let file = draft.fileId ? await getFile(context, draft.fileId) : null;
  if (file?.status !== 'ready') {
    // A transfer that broke off, e.g. with a closed tab: the student does not see it, so it cannot hold their work up.
    await dropFile(context, events, draft);
    file = null;
  }
  // The creator may have changed what is taken since the file was sent: the student decides what to do with it.
  const refusal =
    file &&
    fileRefusal(settingsOf(assignment), { ...file, kind: (draft.fileKind ?? 'file') as FileKind });
  if (refusal) throw new AssignmentError(refusal);
  if (!file && answer === '') throw new AssignmentError('incomplete');
  const due = await dueFor(context, assignment, { ...place, now });
  Object.assign(draft, {
    status: 'waiting',
    text: answer,
    message,
    points: assignment.points,
    pass: assignment.pass,
    dueOn: due,
    late: due !== null && calendarDateIn(now, place.timeZone) > due,
    sentAt: now,
  });
  await context.em.flush();
  await events.emit(context, submissionSent, { submissionId: draft.id });
}

// ---- Grading ---------------------------------------------------------------------------------------------------

export interface SubmissionSummary {
  id: string;
  lessonId: string;
  courseId: string;
  userId: string;
  number: number;
  status: WorkStatus;
  score: number | null;
  points: number;
  late: boolean;
  sentAt: Date;
}

const summaryOf = (row: SubmissionRow): SubmissionSummary => ({
  id: row.id,
  lessonId: row.lessonId,
  courseId: row.courseId,
  userId: row.userId,
  number: row.number,
  status: row.status as WorkStatus,
  score: row.score ?? null,
  points: row.points,
  late: row.late,
  sentAt: row.sentAt ?? row.startedAt,
});

export const SUBMISSIONS_PAGE_SIZE_MAX = 100;

const LIST_SCHEMA = z.object({
  courseId: z.uuid(),
  /** Only those that wait for a grade, the oldest first; else all, the newest first. */
  waiting: z.boolean(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(SUBMISSIONS_PAGE_SIZE_MAX),
});

/** The sent work of a course, a page at a time (mockup Grading). */
export async function listSubmissions(
  context: TenantContext,
  options: z.input<typeof LIST_SCHEMA>,
): Promise<{ submissions: SubmissionSummary[]; total: number }> {
  const { courseId, waiting, page, pageSize } = LIST_SCHEMA.parse(options);
  const lessons = assignmentLessons(await getCourse(context, courseId));
  if (lessons.length === 0) return { submissions: [], total: 0 };
  const direction = waiting ? 'asc' : 'desc';
  const [rows, total] = await context.em.findAndCount(
    Submission,
    {
      lessonId: { $in: lessons.map(({ id }) => id) },
      status: waiting ? 'waiting' : { $ne: 'draft' },
    },
    {
      orderBy: { sentAt: direction, id: direction },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  return { submissions: rows.map(summaryOf), total };
}

export interface CourseWork {
  courseId: string;
  title: string;
  count: number;
}

/** How much work waits for a grade in each course; courses with none are left out. */
export async function waitingWork(context: TenantContext): Promise<CourseWork[]> {
  const rows = await context.em.find(
    Submission,
    { status: 'waiting' },
    { fields: ['courseId', 'lessonId'] },
  );
  const counts: CourseWork[] = [];
  for (const [courseId, waiting] of Map.groupBy(rows, (row) => row.courseId)) {
    const course = await getCourse(context, courseId);
    const ids = new Set(assignmentLessons(course).map(({ id }) => id));
    const count = waiting.filter(({ lessonId }) => ids.has(lessonId)).length;
    if (course && count > 0) counts.push({ courseId, title: course.title, count });
  }
  return counts;
}

/** Sent work with everything the creator sees. */
export interface SubmissionDetail extends SubmissionSummary {
  file: WorkFile | null;
  text: string;
  message: string;
  pass: number;
  comment: string;
  dueOn: string | null;
  /** What the student sent before this, the newest first. */
  earlier: SentWork[];
  /** Whether it can be graded: the student's latest work. */
  latest: boolean;
  /** Attempts left after it. */
  attemptsLeft: number;
  /** Whether the student needs another attempt: none left, and the last one was not enough. */
  mayAllow: boolean;
}

export async function getSubmission(
  context: TenantContext,
  submissionId: string,
): Promise<SubmissionDetail | null> {
  const { em } = context;
  const row = isId(submissionId) ? await em.findOne(Submission, { id: submissionId }) : null;
  if (!row || !isSent(row)) return null;
  const sent = (await workOf(context, row)).filter(isSent);
  const assignment = await em.findOne(Assignment, { lessonId: row.lessonId });
  const left = assignment ? await attemptsLeft(context, assignment.attempts, row, sent.length) : 0;
  return {
    ...summaryOf(row),
    file: await fileOf(context, row),
    text: row.text,
    message: row.message,
    pass: row.pass,
    comment: row.comment,
    dueOn: row.dueOn ?? null,
    earlier: await sentViews(
      context,
      sent.filter(({ number }) => number < row.number),
    ),
    latest: sent[0]?.id === row.id,
    attemptsLeft: left,
    mayAllow: Boolean(assignment) && left === 0 && sent[0]?.status === 'returned',
  };
}

/**
 * Grades the student's latest work, again if need be, and tells them (D5): enough points pass it and complete the
 * lesson, fewer return it for changes, with a comment. What was passed stays passed.
 */
export async function gradeSubmission(
  context: TenantContext,
  events: EventBus,
  { submissionId, now = new Date(), ...grade }: GradeInput & { submissionId: string; now?: Date },
): Promise<void> {
  const { score, comment } = GRADE_SCHEMA.parse(grade);
  const row = await holdSubmission(context, submissionId);
  if (!row || !isSent(row)) throw new AssignmentError('not-found');
  if (score > row.points) throw new AssignmentError('invalid-points');
  const passed = passes(score, row.pass);
  if (!passed && row.status === 'passed') throw new AssignmentError('passed');
  if (!passed && comment.length < COMMENT_MIN_LENGTH) throw new AssignmentError('comment-required');
  const rows = await workOf(context, row);
  if (rows.find(isSent)?.id !== row.id) throw new AssignmentError('superseded');
  Object.assign(row, { score, comment, status: passed ? 'passed' : 'returned', gradedAt: now });
  const draft = rows.find((each) => !isSent(each));
  if (passed && draft) {
    // The better grade came while they worked on changes nobody needs any more.
    await dropFile(context, events, draft);
    context.em.remove(draft);
  }
  await context.em.flush();
  const { userId, courseId, lessonId } = row;
  if (passed) await passLesson(context, events, { userId, courseId, lessonId, now });
  await events.emit(context, submissionGraded, { submissionId: row.id });
}

/** "Daj dodatkowe podejście": one more attempt for a student who used all of theirs. */
export async function allowSubmission(context: TenantContext, submissionId: string): Promise<void> {
  const held = await holdSubmission(context, submissionId);
  if (!held) throw new AssignmentError('not-found');
  if (!(await getSubmission(context, submissionId))?.mayAllow) {
    throw new AssignmentError('not-needed');
  }
  const { em, tenantId } = context;
  const { lessonId, userId } = held;
  const assignment = await em.findOneOrFail(Assignment, { lessonId });
  const used = await em.count(Submission, { lessonId, userId, status: { $ne: 'draft' } });
  const row = await em.findOne(AssignmentAllowance, { lessonId, userId }, { refresh: true });
  // Counted from what they used: the creator may have lowered the assignment's own limit meanwhile.
  const attempts = used + 1 - assignment.attempts;
  if (row) row.attempts = attempts;
  else em.create(AssignmentAllowance, { tenantId, lessonId, userId, attempts });
  await em.flush();
}

// ---- Data ------------------------------------------------------------------------------------------------------

export interface ExportedSubmission {
  userId: string;
  courseId: string;
  lessonId: string;
  number: number;
  status: SubmissionStatus;
  /** Its name, size and type are in the files. */
  fileId: string | null;
  text: string;
  message: string;
  score: number | null;
  points: number;
  pass: number;
  comment: string;
  dueOn: string | null;
  late: boolean;
  startedAt: Date;
  sentAt: Date | null;
  gradedAt: Date | null;
}

const exported = (row: SubmissionRow): ExportedSubmission => ({
  userId: row.userId,
  courseId: row.courseId,
  lessonId: row.lessonId,
  number: row.number,
  status: row.status as SubmissionStatus,
  fileId: row.fileId ?? null,
  text: row.text,
  message: row.message,
  score: row.score ?? null,
  points: row.points,
  pass: row.pass,
  comment: row.comment,
  dueOn: row.dueOn ?? null,
  late: row.late,
  startedAt: row.startedAt,
  sentAt: row.sentAt ?? null,
  gradedAt: row.gradedAt ?? null,
});

const OLDEST_FIRST = { orderBy: { startedAt: 'asc', number: 'asc', id: 'asc' } } as const;

/** All work of the platform, for its export of data (ADR 0015). */
export async function exportSubmissions({ em }: TenantContext): Promise<ExportedSubmission[]> {
  return (await em.find(Submission, {}, OLDEST_FIRST)).map(exported);
}

/** The person's own work, with the names of its files (ADR 0041). */
export async function exportStudentSubmissions(
  context: TenantContext,
  userId: string,
): Promise<(ExportedSubmission & { file: string | null })[]> {
  const rows = await context.em.find(Submission, { userId: z.uuid().parse(userId) }, OLDEST_FIRST);
  const own: (ExportedSubmission & { file: string | null })[] = [];
  for (const row of rows) {
    own.push({ ...exported(row), file: (await fileOf(context, row))?.name ?? null });
  }
  return own;
}

/** Deletes all work of a student who deletes their account, its files included (ADR 0041). */
export async function deleteStudentSubmissions(
  context: TenantContext,
  events: EventBus,
  userId: string,
): Promise<void> {
  const { em } = context;
  const id = z.uuid().parse(userId);
  for (const row of await em.find(Submission, { userId: id })) {
    await dropFile(context, events, row);
    em.remove(row);
  }
  await em.flush();
  await em.nativeDelete(AssignmentAllowance, { userId: id });
}
