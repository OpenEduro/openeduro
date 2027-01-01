import { randomInt } from 'node:crypto';
import type { InferEntity } from '@mikro-orm/core';
import { getCourse, type CourseDetail } from '@openeduro/courses';
import {
  passLesson,
  lessonAvailability,
  workOnLesson,
  EnrolmentError,
} from '@openeduro/enrolments';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { Quiz, QuizAllowance, QuizAttempt } from './entity';
import { QuizError, isId } from './errors';
import { attemptGraded, attemptTimeUp, attemptWaiting } from './events';
import { settingsOf } from './quizzes';
import {
  GRACE_SECONDS,
  STARTS_PER_HOUR,
  asked,
  choicesOf,
  outcomeOf,
  questionsFor,
  resultOf,
  scoreOf,
  shownCount,
  toGrade,
  unanswered,
  type Answers,
  type AskedQuestion,
  type Grades,
  type Outcome,
  type Question,
  type QuestionResult,
} from './rules';
import { ANSWERS_SCHEMA, GRADES_SCHEMA, type GradesInput } from './schemas';

// A student's attempts at a quiz and their grades (ADR 0055). Whatever changes them holds the student's lock on that
// quiz, so a sent form, the end of the time and a grade come one after another.

type AttemptRow = InferEntity<typeof QuizAttempt>;

/** The browser's countdown may end a moment before the server's. */
const EARLY_MS = 2000;
const HOUR_MS = 3_600_000;
const GRACE_MS = GRACE_SECONDS * 1000;
/** A job starts by the database's clock and the time is checked by the worker's. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

export type AttemptStatus = 'open' | Outcome;

async function lockStudent(
  { em, tenantId }: TenantContext,
  { lessonId, userId }: { lessonId: string; userId: string },
): Promise<void> {
  await em.execute('select pg_advisory_xact_lock(hashtextextended(?, 0))', [
    `quizzes:${tenantId}:${lessonId}:${userId}`,
  ]);
}

/** The attempt, read again under its student's lock. */
async function holdAttempt(context: TenantContext, attemptId: string): Promise<AttemptRow | null> {
  if (!isId(attemptId)) return null;
  const found = await context.em.findOne(QuizAttempt, { id: attemptId });
  if (!found) return null;
  await lockStudent(context, found);
  return context.em.findOne(QuizAttempt, { id: attemptId }, { refresh: true });
}

/** What of the student's form belongs to the attempt's questions: anything else is dropped. */
function answersTo(questions: readonly Question[], input: unknown): Answers {
  const given = ANSWERS_SCHEMA.parse(input);
  const known: Answers = {};
  for (const question of questions) {
    const answer = given[question.id];
    if (question.type === 'open') {
      if (typeof answer === 'string') known[question.id] = answer;
      continue;
    }
    if (!Array.isArray(answer)) continue;
    const choices = choicesOf(question);
    const chosen = [...new Set(answer)].filter((id) => choices.includes(id));
    known[question.id] = question.type === 'multi' ? chosen : chosen.slice(0, 1);
  }
  return known;
}

const isOver = ({ endsAt }: AttemptRow, now: Date, grace: number): boolean =>
  Boolean(endsAt) && now.getTime() > (endsAt?.getTime() ?? 0) + grace;

/** Counts the points with the grades there are; what was passed stays passed. Passing completes the lesson. */
async function settle(
  context: TenantContext,
  events: EventBus,
  attempt: AttemptRow,
  now: Date,
): Promise<void> {
  const score = scoreOf(attempt.questions, attempt.answers, attempt.grades);
  attempt.percent = score.percent;
  if (attempt.status !== 'passed') attempt.status = outcomeOf(score, attempt.pass);
  await context.em.flush();
  if (attempt.status !== 'passed') return;
  const { userId, courseId, lessonId } = attempt;
  await passLesson(context, events, { userId, courseId, lessonId, now });
}

/** Ends an open attempt with the answers it has. */
async function send(
  context: TenantContext,
  events: EventBus,
  attempt: AttemptRow,
  now: Date,
): Promise<void> {
  const { endsAt } = attempt;
  attempt.sentAt = endsAt && endsAt < now ? endsAt : now;
  await settle(context, events, attempt, attempt.sentAt);
  if (attempt.status === 'waiting') {
    await events.emit(context, attemptWaiting, { attemptId: attempt.id });
  }
}

const EVERY_ATTEMPT = { orderBy: { number: 'desc' }, refresh: true } as const;

/** The student's attempts, the newest first, with one whose time is over already sent. */
async function attemptsOf(
  context: TenantContext,
  events: EventBus,
  { lessonId, userId }: { lessonId: string; userId: string },
  now: Date,
): Promise<AttemptRow[]> {
  const rows = await context.em.find(QuizAttempt, { lessonId, userId }, EVERY_ATTEMPT);
  const late = rows.find((row) => row.status === 'open' && isOver(row, now, GRACE_MS));
  if (late) await send(context, events, late, now);
  return rows;
}

/** How many attempts the student has left; null without a limit. */
async function attemptsLeft(
  { em }: TenantContext,
  allowed: number,
  { lessonId, userId, used }: { lessonId: string; userId: string; used: number },
): Promise<number | null> {
  if (allowed === 0) return null;
  const extra = await em.findOne(QuizAllowance, { lessonId, userId }, { refresh: true });
  return Math.max(0, allowed + (extra?.attempts ?? 0) - used);
}

/** An attempt the student is working on. */
export interface OpenAttempt {
  id: string;
  number: number;
  questions: AskedQuestion[];
  answers: Answers;
  endsAt: Date | null;
}

/** An attempt that was sent, as its student sees it. */
export interface SentAttempt {
  id: string;
  number: number;
  status: Outcome;
  percent: number;
  pass: number;
  sentAt: Date;
  /** Open answers without a grade yet. */
  pending: number;
  /** Whether the correct answers are shown: after passing, or with no attempt left (D5). */
  revealed: boolean;
  questions: QuestionResult[];
}

export interface StudentQuiz {
  /** How many questions an attempt has; 0 while the creator has not written any. */
  questions: number;
  pass: number;
  minutes: number;
  /** Null without a limit. */
  attempts: number | null;
  attemptsLeft: number | null;
  passed: boolean;
  open: OpenAttempt | null;
  /** The attempt whose result shows: the passed one, else the last. */
  last: SentAttempt | null;
  /** Why no attempt can start now; null when one can. */
  refusal: 'passed' | 'waiting' | 'no-attempts' | 'not-available' | null;
}

const openView = (row: AttemptRow): OpenAttempt => ({
  id: row.id,
  number: row.number,
  questions: row.questions.map(asked),
  answers: row.answers,
  endsAt: row.endsAt ?? null,
});

function sentView(row: AttemptRow, revealed: boolean): SentAttempt {
  return {
    id: row.id,
    number: row.number,
    status: row.status as Outcome,
    percent: row.percent ?? 0,
    pass: row.pass,
    sentAt: row.sentAt ?? row.startedAt,
    pending: toGrade(row.questions, row.answers, row.grades).length,
    revealed,
    questions: row.questions.map((question) =>
      resultOf(question, row.answers, row.grades, { revealed }),
    ),
  };
}

const PLACE_SCHEMA = z.object({ userId: z.uuid(), lessonId: z.uuid() });

/**
 * What the student sees of a quiz. The caller checks first that they may open it (enrolments' `lessonAvailability`)
 * and takes `userId` from the session.
 */
export async function studentQuiz(
  context: TenantContext,
  events: EventBus,
  input: { userId: string; lessonId: string; now?: Date },
): Promise<StudentQuiz> {
  const place = PLACE_SCHEMA.parse(input);
  const now = input.now ?? new Date();
  await lockStudent(context, place);
  const row = await context.em.findOne(Quiz, { lessonId: place.lessonId });
  const rows = await attemptsOf(context, events, place, now);
  const settings = row && settingsOf(row);
  const left = await attemptsLeft(context, settings?.attempts ?? 0, {
    ...place,
    used: rows.length,
  });
  const open = rows.find(({ status }) => status === 'open');
  const sent = rows.filter(({ status }) => status !== 'open');
  const passed = sent.find(({ status }) => status === 'passed');
  const last = passed ?? sent[0];
  const refusal = passed
    ? 'passed'
    : sent.some(({ status }) => status === 'waiting')
      ? 'waiting'
      : left === 0
        ? 'no-attempts'
        : row
          ? null
          : 'not-available';
  return {
    questions: row ? shownCount(row.questions.length, row.draw ?? null) : 0,
    pass: settings?.pass ?? 0,
    minutes: settings?.minutes ?? 0,
    attempts: settings?.attempts ? settings.attempts : null,
    attemptsLeft: left,
    passed: Boolean(passed),
    open: open ? openView(open) : null,
    // While another attempt is open or possible, the right answers would give it away.
    last: last ? sentView(last, Boolean(passed) || (left === 0 && !open)) : null,
    refusal,
  };
}

/** The enrolments' refusal in this module's words. */
function notAvailable(error: unknown): never {
  throw error instanceof EnrolmentError ? new QuizError('not-available') : error;
}

const START_SCHEMA = PLACE_SCHEMA.extend({
  courseId: z.uuid(),
  timeZone: z.string(),
  now: z.date().optional(),
});
export type StartAttemptInput = z.input<typeof START_SCHEMA>;

/** Starts an attempt with questions of its own, or goes on with the one under way. */
export async function startAttempt(
  context: TenantContext,
  events: EventBus,
  input: StartAttemptInput,
): Promise<void> {
  const { now = new Date(), ...place } = START_SCHEMA.parse(input);
  const { userId, lessonId, courseId } = place;
  const { em, tenantId } = context;
  await lockStudent(context, place);
  const current = await studentQuiz(context, events, { userId, lessonId, now });
  if (current.open) return;
  if (current.refusal) throw new QuizError(current.refusal);
  const row = await em.findOneOrFail(Quiz, { lessonId });
  const rows = await em.find(QuizAttempt, { lessonId, userId }, EVERY_ATTEMPT);
  const recent = rows.filter(({ startedAt }) => startedAt.getTime() > now.getTime() - HOUR_MS);
  if (recent.length >= STARTS_PER_HOUR) throw new QuizError('too-many');
  // Refuses a student who may not open the lesson, and leads "Kontynuuj" here.
  await workOnLesson(context, { ...place, now }).catch(notAvailable);
  const settings = settingsOf(row);
  const endsAt = settings.minutes ? new Date(now.getTime() + settings.minutes * 60_000) : null;
  const attempt = em.create(QuizAttempt, {
    tenantId,
    courseId,
    lessonId,
    userId,
    number: (rows[0]?.number ?? 0) + 1,
    status: 'open',
    pass: settings.pass,
    questions: questionsFor(row.questions, settings, (limit) => randomInt(limit)),
    answers: {},
    grades: {},
    percent: null,
    startedAt: now,
    endsAt,
    sentAt: null,
    gradedAt: null,
  });
  await em.flush();
  if (endsAt) {
    const startAfter = new Date(endsAt.getTime() + GRACE_MS);
    await events.emit(context, attemptTimeUp, { attemptId: attempt.id }, { startAfter });
  }
}

export interface AnswerInput {
  attemptId: string;
  userId: string;
  /** The answers given or changed since the last save; the others stay as they are. */
  answers: unknown;
  timeZone: string;
  now?: Date;
}

/** The person's own attempt while it can still be answered, by somebody who may open the lesson. */
async function answerable(
  context: TenantContext,
  { attemptId, userId, timeZone, now = new Date() }: AnswerInput,
): Promise<AttemptRow> {
  const attempt = await holdAttempt(context, attemptId);
  if (attempt?.userId !== userId) throw new QuizError('not-found');
  if (attempt.status !== 'open' || isOver(attempt, now, GRACE_MS)) throw new QuizError('sent');
  const { courseId, lessonId } = attempt;
  const place = { userId, courseId, lessonId, timeZone, now };
  const { state } = await lessonAvailability(context, place).catch(notAvailable);
  if (state !== 'available') throw new QuizError('not-available');
  return attempt;
}

/** The saved answers with those that come now, so another tab's answers are not lost. */
const withAnswers = (attempt: AttemptRow, input: unknown): Answers => ({
  ...attempt.answers,
  ...answersTo(attempt.questions, input),
});

/** Keeps what the student answered so far. */
export async function saveAnswers(context: TenantContext, input: AnswerInput): Promise<void> {
  const attempt = await answerable(context, input);
  attempt.answers = withAnswers(attempt, input.answers);
  await context.em.flush();
}

/** "Wyślij odpowiedzi": everything has to be answered, unless the time is over. */
export async function sendAttempt(
  context: TenantContext,
  events: EventBus,
  input: AnswerInput,
): Promise<void> {
  const { now = new Date() } = input;
  const attempt = await answerable(context, input);
  const answers = withAnswers(attempt, input.answers);
  const missing = unanswered(attempt.questions, answers);
  if (missing.length > 0 && !isOver(attempt, now, -EARLY_MS))
    throw new QuizError('incomplete', missing);
  attempt.answers = answers;
  await send(context, events, attempt, now);
}

/** The job of `attemptTimeUp`: again, or for an attempt sent in time, it changes nothing. */
export async function endAttempt(
  context: TenantContext,
  events: EventBus,
  attemptId: string,
  now: Date = new Date(),
): Promise<void> {
  const attempt = await holdAttempt(context, attemptId);
  if (attempt?.status !== 'open' || !attempt.endsAt) return;
  if (!isOver(attempt, now, -CLOCK_TOLERANCE_MS)) return;
  await send(context, events, attempt, now);
}

// ---- Grading ---------------------------------------------------------------------------------------------------

export interface AttemptSummary {
  id: string;
  lessonId: string;
  courseId: string;
  userId: string;
  number: number;
  status: Outcome;
  percent: number;
  sentAt: Date;
  /** Open answers without a grade. */
  pending: number;
}

const summaryOf = (row: AttemptRow): AttemptSummary => ({
  id: row.id,
  lessonId: row.lessonId,
  courseId: row.courseId,
  userId: row.userId,
  number: row.number,
  status: row.status as Outcome,
  percent: row.percent ?? 0,
  sentAt: row.sentAt ?? row.startedAt,
  pending: toGrade(row.questions, row.answers, row.grades).length,
});

export const ATTEMPTS_PAGE_SIZE_MAX = 100;

const LIST_SCHEMA = z.object({
  courseId: z.uuid(),
  /** Only those that wait for a grade, the oldest first; else all, the newest first. */
  waiting: z.boolean(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(ATTEMPTS_PAGE_SIZE_MAX),
});

/** The quizzes in the course's program now: those that left it are not listed. */
function quizIds(course: CourseDetail | null): string[] {
  return (course?.modules ?? []).flatMap(({ lessons }) =>
    lessons.filter(({ kind }) => kind === 'quiz').map(({ id }) => id),
  );
}

/** The sent attempts of a course, a page at a time (mockup Grading). */
export async function listAttempts(
  context: TenantContext,
  options: z.input<typeof LIST_SCHEMA>,
): Promise<{ attempts: AttemptSummary[]; total: number }> {
  const { courseId, waiting, page, pageSize } = LIST_SCHEMA.parse(options);
  const lessonIds = quizIds(await getCourse(context, courseId));
  if (lessonIds.length === 0) return { attempts: [], total: 0 };
  const direction = waiting ? 'asc' : 'desc';
  const [rows, total] = await context.em.findAndCount(
    QuizAttempt,
    { lessonId: { $in: lessonIds }, status: waiting ? 'waiting' : { $ne: 'open' } },
    {
      orderBy: { sentAt: direction, id: direction },
      limit: pageSize,
      offset: (page - 1) * pageSize,
    },
  );
  return { attempts: rows.map(summaryOf), total };
}

export interface CourseToGrade {
  courseId: string;
  title: string;
  count: number;
}

/** How many attempts wait for a grade in each course; courses with none are left out. */
export async function waitingCounts(context: TenantContext): Promise<CourseToGrade[]> {
  const rows = await context.em.find(
    QuizAttempt,
    { status: 'waiting' },
    { fields: ['courseId', 'lessonId'] },
  );
  const counts: CourseToGrade[] = [];
  for (const [courseId, waiting] of Map.groupBy(rows, (row) => row.courseId)) {
    const course = await getCourse(context, courseId);
    const lessonIds = quizIds(course);
    const count = waiting.filter(({ lessonId }) => lessonIds.includes(lessonId)).length;
    if (course && count > 0) counts.push({ courseId, title: course.title, count });
  }
  return counts;
}

/** A sent attempt with everything the creator sees. */
export interface AttemptDetail extends AttemptSummary {
  pass: number;
  questions: QuestionResult[];
  /** Whether the student could use another attempt: none left, and nothing passed or waiting. */
  mayAllow: boolean;
}

export async function getAttempt(
  context: TenantContext,
  attemptId: string,
): Promise<AttemptDetail | null> {
  const { em } = context;
  const row = isId(attemptId) ? await em.findOne(QuizAttempt, { id: attemptId }) : null;
  if (!row || row.status === 'open') return null;
  return {
    ...summaryOf(row),
    pass: row.pass,
    questions: row.questions.map((question) =>
      resultOf(question, row.answers, row.grades, { revealed: true }),
    ),
    mayAllow: await mayAllow(context, row),
  };
}

/**
 * Grades every open answer of a sent attempt, again if need be, and tells the student. What was passed stays passed.
 * Every answered open question needs a grade.
 */
export async function gradeAttempt(
  context: TenantContext,
  events: EventBus,
  { attemptId, grades, now = new Date() }: { attemptId: string; grades: GradesInput; now?: Date },
): Promise<void> {
  const given = GRADES_SCHEMA.parse(grades);
  const attempt = await holdAttempt(context, attemptId);
  if (!attempt || attempt.status === 'open') throw new QuizError('not-found');
  const open = toGrade(attempt.questions, attempt.answers);
  if (open.length === 0) throw new QuizError('not-found');
  const missing = open.filter(({ id }) => !given[id]).map(({ id }) => id);
  if (missing.length > 0) throw new QuizError('incomplete', missing);
  attempt.grades = Object.fromEntries(
    open.flatMap(({ id }) => (given[id] ? [[id, given[id]]] : [])),
  ) as Grades;
  attempt.gradedAt = now;
  await settle(context, events, attempt, now);
  await events.emit(context, attemptGraded, { attemptId: attempt.id });
}

async function mayAllow(
  context: TenantContext,
  { lessonId, userId }: { lessonId: string; userId: string },
): Promise<boolean> {
  const { em } = context;
  const quiz = await em.findOne(Quiz, { lessonId });
  const rows = await em.find(QuizAttempt, { lessonId, userId }, { fields: ['status'] });
  if (!quiz || rows.some(({ status }) => status !== 'failed')) return false;
  const used = rows.length;
  return (await attemptsLeft(context, quiz.attempts, { lessonId, userId, used })) === 0;
}

/** "Daj dodatkowe podejście": one more attempt for a student who used all of theirs. */
export async function allowAttempt(context: TenantContext, attemptId: string): Promise<void> {
  const attempt = await holdAttempt(context, attemptId);
  if (!attempt) throw new QuizError('not-found');
  if (!(await mayAllow(context, attempt))) throw new QuizError('not-needed');
  const { em, tenantId } = context;
  const { lessonId, userId } = attempt;
  const quiz = await em.findOneOrFail(Quiz, { lessonId });
  const used = await em.count(QuizAttempt, { lessonId, userId });
  const row = await em.findOne(QuizAllowance, { lessonId, userId }, { refresh: true });
  // Counted from what they used: the creator may have lowered the quiz's own limit meanwhile.
  const attempts = used + 1 - quiz.attempts;
  if (row) row.attempts = attempts;
  else em.create(QuizAllowance, { tenantId, lessonId, userId, attempts });
  await em.flush();
}

// ---- Data ------------------------------------------------------------------------------------------------------

export interface ExportedAttempt {
  userId: string;
  courseId: string;
  lessonId: string;
  number: number;
  status: AttemptStatus;
  percent: number | null;
  pass: number;
  startedAt: Date;
  sentAt: Date | null;
  gradedAt: Date | null;
  questions: QuestionResult[];
}

const exported = (row: AttemptRow, revealed: boolean): ExportedAttempt => ({
  userId: row.userId,
  courseId: row.courseId,
  lessonId: row.lessonId,
  number: row.number,
  status: row.status as AttemptStatus,
  percent: row.percent ?? null,
  pass: row.pass,
  startedAt: row.startedAt,
  sentAt: row.sentAt ?? null,
  gradedAt: row.gradedAt ?? null,
  questions: row.questions.map((question) => {
    const result = resultOf(question, row.answers, row.grades, { revealed });
    // Before it is sent, an attempt tells nobody which answers are right.
    return row.status === 'open'
      ? { ...result, right: null, correct: null, explanation: '' }
      : result;
  }),
});

const OLDEST_FIRST = { orderBy: { startedAt: 'asc', id: 'asc' } } as const;

/** Every attempt of the platform, for its export of data (ADR 0015). */
export async function exportAttempts({ em }: TenantContext): Promise<ExportedAttempt[]> {
  return (await em.find(QuizAttempt, {}, OLDEST_FIRST)).map((row) => exported(row, true));
}

/** The person's own attempts (ADR 0041); the right answers only of what they passed, as other attempts may follow. */
export async function exportStudentAttempts(
  { em }: TenantContext,
  userId: string,
): Promise<ExportedAttempt[]> {
  const rows = await em.find(QuizAttempt, { userId: z.uuid().parse(userId) }, OLDEST_FIRST);
  return rows.map((row) =>
    exported(
      row,
      rows.some((each) => each.lessonId === row.lessonId && each.status === 'passed'),
    ),
  );
}

/** Deletes everything of a student who deletes their account (ADR 0041). */
export async function deleteStudentAttempts({ em }: TenantContext, userId: string): Promise<void> {
  const id = z.uuid().parse(userId);
  await em.nativeDelete(QuizAttempt, { userId: id });
  await em.nativeDelete(QuizAllowance, { userId: id });
}
