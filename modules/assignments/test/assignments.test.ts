import { randomUUID } from 'node:crypto';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseLessonImage,
  CourseModule,
  addLesson,
  addModule,
  createCourse,
  deleteLesson,
  publishCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import {
  Enrolment,
  LessonProgress,
  StudentActivity,
  courseProgress,
  enrolStudent,
} from '@openeduro/enrolments';
import { StoredFile, deleteTenantFiles, fileDiscarded, getFile } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Assignment,
  AssignmentAllowance,
  DEFAULT_SETTINGS,
  Submission,
  UPLOADS_PER_HOUR,
  WorkAlert,
  addWorkAlert,
  allowSubmission,
  assignmentsModule,
  completeWorkFile,
  copyAssignments,
  deleteStudentSubmissions,
  dropStaleUpload,
  emptyAssignments,
  exportAssignments,
  exportStudentSubmissions,
  exportSubmissions,
  getAssignment,
  getSubmission,
  gradeSubmission,
  listSubmissions,
  removeWorkFile,
  saveAssignment,
  sendWorkAlerts,
  signWorkFilePart,
  startWorkFile,
  studentAssignment,
  submitWork,
  waitingWork,
  type AssignmentSettings,
  type NewWork,
} from '../src/index';

let db: TestDatabase;
const storage = testStorage();
const usage = usageGate(createRegistry([]));
const tenants: string[] = [];

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      Course,
      CourseModule,
      CourseLesson,
      CourseLessonFile,
      CourseLessonImage,
      Enrolment,
      StudentActivity,
      LessonProgress,
      StoredFile,
      Assignment,
      Submission,
      AssignmentAllowance,
      WorkAlert,
    ],
  });
});

afterAll(async () => {
  for (const tenantId of tenants) await deleteTenantFiles(storage, tenantId);
  await db?.drop();
});

const NOW = new Date('2027-01-10T12:00:00Z');
const TIME_ZONE = 'Europe/Warsaw';
const DAY = 24 * 60;
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

const announced: { name: string; payload: Record<string, unknown>; startAfter?: Date }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload, options) => {
    announced.push({
      name: event.name,
      payload: payload as Record<string, unknown>,
      startAfter: options?.startAfter,
    });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const told = (name: string, key: string, value: string) =>
  announced.filter((each) => each.name === name && each.payload[key] === value);

const SETTINGS: AssignmentSettings = {
  ...DEFAULT_SETTINGS,
  instructions: 'Nagraj krótką wypowiedź o swoim sukcesie.',
  forms: ['file', 'recording', 'text'],
  formats: ['pdf'],
  megabytes: 1,
  attempts: 2,
};

/** A published course with one assignment, written at `NOW`, and an enrolled student. */
async function place(settings: Partial<AssignmentSettings> = {}) {
  const tenant = randomUUID();
  tenants.push(tenant);
  const userId = randomUUID();
  const { courseId, lessonId } = await inTenant(tenant, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: `kurs-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Moduł', release: 'immediately' });
    const lesson = await addLesson(ctx, moduleId, { title: 'Nagranie', kind: 'assignment' });
    await saveAssignment(ctx, lesson, { revision: 0, ...SETTINGS, ...settings });
    await ctx.em.nativeUpdate(Assignment, { lessonId: lesson }, { createdAt: NOW });
    await publishCourse(ctx, id);
    await enrolStudent(ctx, bus, {
      courseId: id,
      userId,
      accessUntil: minutes(30 * DAY),
      welcome: false,
      now: NOW,
    });
    return { courseId: id, lessonId: lesson };
  });
  return { tenant, userId, courseId, lessonId };
}
type Place = Awaited<ReturnType<typeof place>>;

const at = (p: Place, now: Date = NOW) => ({
  userId: p.userId,
  courseId: p.courseId,
  lessonId: p.lessonId,
  timeZone: TIME_ZONE,
  now,
});
const view = (p: Place, now = NOW) =>
  inTenant(p.tenant, (ctx) => studentAssignment(ctx, at(p, now)));
const hand = (p: Place, text = 'Skróciłam czas o 20%.', now = NOW) =>
  inTenant(p.tenant, (ctx) => submitWork(ctx, bus, { ...at(p, now), text, message: '' }));
const grade = (p: Place, submissionId: string, score: number, comment = '', now = NOW) =>
  inTenant(p.tenant, (ctx) => gradeSubmission(ctx, bus, { submissionId, score, comment, now }));
const latest = async (p: Place) => (await view(p)).sent[0]?.id ?? '';
const completed = async (p: Place) =>
  (await inTenant(p.tenant, (ctx) => courseProgress(ctx, at(p)))).lessons[0]?.completed;
const fileIn = (p: Place, id: string) => inTenant(p.tenant, (ctx) => getFile(ctx, id));

const start = (
  p: Place,
  { name = 'plan.pdf', size = 4, kind = 'file' as 'file' | 'video' | 'audio', now = NOW } = {},
) =>
  inTenant(p.tenant, (ctx) =>
    startWorkFile(ctx, { storage, usage, events: bus }, { ...at(p, now), name, size, kind }),
  );

/** Sends a whole file the way the browser does. */
async function upload(p: Place, name = 'plan.pdf', kind: 'file' | 'video' | 'audio' = 'file') {
  const fileId = await start(p, { name, kind });
  const own = { userId: p.userId, lessonId: p.lessonId, fileId };
  const target = await inTenant(p.tenant, (ctx) =>
    signWorkFilePart(ctx, storage, { ...own, part: { partNumber: 1, size: 4 } }),
  );
  const sent = await fetch(target.url, { method: target.method, body: 'work' });
  const parts = [{ partNumber: 1, etag: sent.headers.get('etag') ?? '' }];
  const result = await inTenant(p.tenant, (ctx) =>
    completeWorkFile(ctx, storage, { ...own, parts }),
  );
  expect(result.ok).toBe(true);
  return fileId;
}

describe('the assignment editor', () => {
  it('saves the whole assignment and counts its revisions', async () => {
    const p = await place();
    const save = (revision: number, change: Partial<AssignmentSettings> = {}) =>
      inTenant(p.tenant, (ctx) =>
        saveAssignment(ctx, p.lessonId, { revision, ...SETTINGS, ...change }),
      );
    expect(await save(1, { points: 20, pass: 15, formats: ['zip', 'pdf', 'pdf'] })).toBe(2);
    expect(await refusal(save(1))).toMatchObject({ code: 'conflict' });
    const saved = await inTenant(p.tenant, (ctx) => getAssignment(ctx, p.lessonId));
    expect(saved).toMatchObject({
      courseId: p.courseId,
      revision: 2,
      settings: { points: 20, pass: 15, formats: ['pdf', 'zip'] },
    });
    for (const wrong of [
      { forms: [] },
      { formats: [] },
      { pass: 11 },
      { instructions: 'Za krótko' },
      { attempts: 6 },
      { dueDays: 91 },
      { megabytes: 2049 },
    ]) {
      expect(await refusal(save(2, wrong))).toBeInstanceOf(ZodError);
    }
    expect(await save(2, { forms: ['text'], formats: [] })).toBe(3);
  });

  it('is only for lessons that are assignments', async () => {
    const p = await place();
    const other = await inTenant(p.tenant, async (ctx) => {
      const moduleId = await addModule(ctx, p.courseId, { title: 'Drugi', release: 'immediately' });
      return addLesson(ctx, moduleId, { title: 'Tekst', kind: 'text' });
    });
    for (const lessonId of [other, randomUUID()]) {
      const saving = inTenant(p.tenant, (ctx) =>
        saveAssignment(ctx, lessonId, { revision: 0, ...SETTINGS }),
      );
      expect(await refusal(saving)).toMatchObject({ code: 'not-found' });
    }
    expect(await inTenant(p.tenant, (ctx) => getAssignment(ctx, 'nic'))).toBeNull();
  });

  it('names those without instructions, and copies the others to a copied course', async () => {
    const p = await place();
    await inTenant(p.tenant, async (ctx) => {
      const moduleId = await addModule(ctx, p.courseId, { title: 'Drugi', release: 'immediately' });
      const empty = await addLesson(ctx, moduleId, { title: 'Puste', kind: 'assignment' });
      expect(await emptyAssignments(ctx, p.courseId)).toEqual([{ id: empty, title: 'Puste' }]);
      await hand(p);
      const copyId = await createCourse(ctx, usage, {
        title: 'Kopia',
        slug: 'kopia',
        language: 'pl',
        start: 'copy',
        sourceId: p.courseId,
      });
      await copyAssignments(ctx, { sourceId: p.courseId, copyId });
      const copied = (await exportAssignments(ctx)).filter(({ courseId }) => courseId === copyId);
      expect(copied).toHaveLength(1);
      expect(copied[0]).toMatchObject({ settings: SETTINGS, revision: 1 });
      expect(
        (await listSubmissions(ctx, { courseId: copyId, waiting: false, page: 1, pageSize: 10 }))
          .total,
      ).toBe(0);
    });
  });
});

describe("a student's work", () => {
  it('is handed in as text, waits for a grade and can pass the lesson', async () => {
    const p = await place();
    expect(await view(p)).toMatchObject({
      settings: { points: 10, pass: 6 },
      dueOn: null,
      attemptsLeft: 2,
      file: null,
      sent: [],
      refusal: null,
    });
    expect(await refusal(hand(p, '   '))).toMatchObject({ code: 'incomplete' });
    await hand(p);
    const sent = await view(p);
    expect(sent).toMatchObject({
      refusal: 'waiting',
      sent: [{ number: 1, status: 'waiting', text: 'Skróciłam czas o 20%.', score: null }],
    });
    const id = sent.sent[0]?.id ?? '';
    expect(told('assignments.submission-sent', 'submissionId', id)).toHaveLength(1);
    expect(await refusal(hand(p))).toMatchObject({ code: 'waiting' });
    expect(await completed(p)).toBe(false);

    await grade(p, id, 6);
    expect(await view(p)).toMatchObject({
      refusal: 'passed',
      sent: [{ status: 'passed', score: 6, points: 10 }],
    });
    expect(await completed(p)).toBe(true);
    expect(told('assignments.submission-graded', 'submissionId', id)).toHaveLength(1);
    expect(await refusal(hand(p))).toMatchObject({ code: 'passed' });
  });

  it('comes back for changes with a comment, until the attempts are used up', async () => {
    const p = await place();
    await hand(p);
    const first = await latest(p);
    expect(await refusal(grade(p, first, 5))).toMatchObject({ code: 'comment-required' });
    expect(await refusal(grade(p, first, 11, 'Za dużo punktów'))).toMatchObject({
      code: 'invalid-points',
    });
    await grade(p, first, 5, 'Dodaj liczby z kwartału.');
    expect(await view(p)).toMatchObject({
      refusal: null,
      attemptsLeft: 1,
      sent: [{ status: 'returned', comment: 'Dodaj liczby z kwartału.' }],
    });
    await hand(p, 'Skróciłam czas z 5 do 4 dni.');
    const second = await latest(p);
    expect(await refusal(grade(p, first, 9))).toMatchObject({ code: 'superseded' });
    await grade(p, second, 0, 'To nadal nie to zadanie.');
    expect(await view(p)).toMatchObject({ refusal: 'no-attempts', attemptsLeft: 0 });
    expect(await refusal(hand(p))).toMatchObject({ code: 'no-attempts' });

    const detail = await inTenant(p.tenant, (ctx) => getSubmission(ctx, second));
    expect(detail).toMatchObject({ mayAllow: true, latest: true, earlier: [{ number: 1 }] });
    await inTenant(p.tenant, (ctx) => allowSubmission(ctx, second));
    expect(await view(p)).toMatchObject({ refusal: null, attemptsLeft: 1 });
    const again = inTenant(p.tenant, (ctx) => allowSubmission(ctx, second));
    expect(await refusal(again)).toMatchObject({ code: 'not-needed' });
  });

  it('keeps the points it was sent under, and passed work stays passed', async () => {
    const p = await place();
    await hand(p);
    const id = await latest(p);
    await inTenant(p.tenant, (ctx) =>
      saveAssignment(ctx, p.lessonId, { revision: 1, ...SETTINGS, points: 100, pass: 90 }),
    );
    await grade(p, id, 7);
    expect((await view(p)).sent[0]).toMatchObject({ status: 'passed', points: 10, pass: 6 });
    expect(await refusal(grade(p, id, 3, 'Jednak za mało liczb.'))).toMatchObject({
      code: 'passed',
    });
    await grade(p, id, 9, 'Po namyśle więcej.');
    expect((await view(p)).sent[0]).toMatchObject({ status: 'passed', score: 9 });
  });

  it('is marked late after the due day in the platform time zone, and still taken', async () => {
    const p = await place({ dueDays: 7 });
    expect((await view(p)).dueOn).toBe('2027-01-17');
    // 23:30 in Warsaw on the due day, and half past midnight.
    await hand(p, 'W terminie.', new Date('2027-01-17T22:30:00Z'));
    const first = await latest(p);
    await grade(p, first, 1, 'Spróbuj jeszcze raz.');
    await hand(p, 'Po terminie.', new Date('2027-01-17T23:30:00Z'));
    expect((await view(p)).sent.map(({ late }) => late)).toEqual([true, false]);
  });

  it('counts the due date from the day the assignment was written for those enrolled before', async () => {
    const p = await place({ dueDays: 7 });
    await inTenant(p.tenant, (ctx) =>
      ctx.em.nativeUpdate(Assignment, { lessonId: p.lessonId }, { createdAt: minutes(3 * DAY) }),
    );
    expect((await view(p)).dueOn).toBe('2027-01-20');
  });

  it('is not taken from a stranger, after the access ended, or for an unwritten assignment', async () => {
    const p = await place();
    const stranger = { ...p, userId: randomUUID() };
    expect(await refusal(hand(stranger))).toMatchObject({ code: 'not-available' });
    expect(await refusal(hand(p, 'Późno.', minutes(31 * DAY)))).toMatchObject({
      code: 'not-available',
    });
    await inTenant(p.tenant, ({ em }) => em.nativeDelete(Assignment, { lessonId: p.lessonId }));
    expect(await view(p)).toMatchObject({ settings: null, refusal: 'not-available' });
    expect(await refusal(hand(p))).toMatchObject({ code: 'not-available' });
  });

  it('is handed in once when sent twice at the same time', async () => {
    const p = await place();
    const results = await Promise.all([refusal(hand(p)), refusal(hand(p))]);
    expect(results.filter((each) => each === undefined)).toHaveLength(1);
    expect((await view(p)).sent).toHaveLength(1);
  });
});

describe('the file of the work', () => {
  it('waits on the page until it is handed in, and then belongs to the work', async () => {
    const p = await place();
    const fileId = await upload(p);
    expect((await view(p)).file).toEqual({ id: fileId, name: 'plan.pdf', size: 4, kind: 'file' });
    await hand(p, '');
    expect(await view(p)).toMatchObject({
      file: null,
      sent: [{ text: '', file: { id: fileId, name: 'plan.pdf' } }],
    });
  });

  it('is replaced by the next one, which also deletes it', async () => {
    const p = await place();
    const first = await upload(p);
    const second = await upload(p, 'nagranie.webm', 'audio');
    expect((await view(p)).file).toMatchObject({ id: second, kind: 'audio' });
    expect((await fileIn(p, first))?.status).toBe('discarded');
    expect(told(fileDiscarded.name, 'fileId', first)).toHaveLength(1);
    await inTenant(p.tenant, (ctx) =>
      removeWorkFile(ctx, bus, { userId: p.userId, lessonId: p.lessonId, fileId: second }),
    );
    expect((await view(p)).file).toBeNull();
    expect((await fileIn(p, second))?.status).toBe('discarded');
  });

  it('has to be one the assignment takes, and to have arrived', async () => {
    const p = await place();
    expect(await refusal(start(p, { name: 'plan.docx' }))).toMatchObject({ code: 'invalid-type' });
    expect(await refusal(start(p, { size: 2 * 1024 * 1024 }))).toMatchObject({ code: 'too-large' });
  });

  it('does not hold the work up when its transfer broke off', async () => {
    const p = await place();
    const fileId = await start(p);
    expect(await refusal(hand(p, ''))).toMatchObject({ code: 'incomplete' });
    await hand(p);
    expect((await view(p)).sent[0]).toMatchObject({ status: 'waiting', file: null });
    expect((await fileIn(p, fileId))?.status).toBe('discarded');
  });

  it('is not handed in when the assignment no longer takes it', async () => {
    const p = await place();
    const fileId = await upload(p);
    await inTenant(p.tenant, (ctx) =>
      saveAssignment(ctx, p.lessonId, { revision: 1, ...SETTINGS, forms: ['text'] }),
    );
    expect(await refusal(hand(p))).toMatchObject({ code: 'invalid-type' });
    await inTenant(p.tenant, (ctx) =>
      removeWorkFile(ctx, bus, { userId: p.userId, lessonId: p.lessonId, fileId }),
    );
    await hand(p);
    expect((await view(p)).sent[0]).toMatchObject({ status: 'waiting', file: null });
  });

  it("is reached only by its student, and never another person's file", async () => {
    const p = await place();
    const fileId = await start(p);
    const sign = (userId: string, id: string) =>
      inTenant(p.tenant, (ctx) =>
        signWorkFilePart(ctx, storage, {
          userId,
          lessonId: p.lessonId,
          fileId: id,
          part: { partNumber: 1, size: 4 },
        }),
      );
    expect(await refusal(sign(randomUUID(), fileId))).toMatchObject({ code: 'not-found' });
    expect(await refusal(sign(p.userId, randomUUID()))).toMatchObject({ code: 'not-found' });
    expect(await sign(p.userId, fileId)).toMatchObject({ method: 'PUT' });
  });

  it('cannot be taken off once it was handed in', async () => {
    const p = await place();
    const fileId = await upload(p);
    await hand(p, '');
    const removing = inTenant(p.tenant, (ctx) =>
      removeWorkFile(ctx, bus, { userId: p.userId, lessonId: p.lessonId, fileId }),
    );
    expect(await refusal(removing)).toMatchObject({ code: 'not-found' });
  });

  it('asks the usage gate for its bytes, and has an hourly limit', async () => {
    const p = await place();
    const refused = inTenant(p.tenant, (ctx) =>
      startWorkFile(
        ctx,
        { storage, usage: refusingUsageGate({ used: 5, limit: 5 }), events: bus },
        { ...at(p), name: 'plan.pdf', size: 4, kind: 'file' },
      ),
    );
    expect(await refusal(refused)).toMatchObject({ name: 'UsageLimitReached' });
    await start(p);
    await inTenant(p.tenant, ({ em }) =>
      em.nativeUpdate(Submission, { userId: p.userId }, { uploads: UPLOADS_PER_HOUR }),
    );
    expect(await refusal(start(p, { now: minutes(59) }))).toMatchObject({ code: 'too-many' });
    await start(p, { now: minutes(61) });
  });

  it('is deleted a day later when it never arrived whole', async () => {
    const p = await place();
    const fileId = await start(p);
    const [job] = told('assignments.upload-stale', 'fileId', fileId);
    expect(job?.startAfter).toEqual(minutes(DAY));
    const listener = assignmentsModule({ storage: () => storage }).listens[0];
    const run = (payload: unknown) =>
      inTenant(p.tenant, (ctx) => Promise.resolve(listener?.handle(payload as never, ctx)));
    await run(job?.payload);
    expect(await fileIn(p, fileId)).toBeNull();

    const whole = await upload(p);
    await run(told('assignments.upload-stale', 'fileId', whole)[0]?.payload);
    expect((await view(p)).file?.id).toBe(whole);
    await inTenant(p.tenant, (ctx) =>
      dropStaleUpload(ctx, storage, { submissionId: randomUUID(), fileId: whole }),
    );
  });

  it('goes with the changes nobody needs any more once the work is passed after all', async () => {
    const p = await place();
    await hand(p);
    const id = await latest(p);
    await grade(p, id, 5, 'Dodaj liczby z kwartału.');
    const fileId = await upload(p);
    await grade(p, id, 8);
    expect(await view(p)).toMatchObject({ refusal: 'passed', file: null });
    expect((await fileIn(p, fileId))?.status).toBe('discarded');
  });
});

describe('the list of work', () => {
  it('shows what waits, the oldest first, and everything, the newest first', async () => {
    const p = await place();
    const other = { ...p, userId: randomUUID() };
    await inTenant(p.tenant, (ctx) =>
      enrolStudent(ctx, bus, {
        courseId: p.courseId,
        userId: other.userId,
        accessUntil: null,
        welcome: false,
        now: NOW,
      }),
    );
    await hand(other, 'Druga praca.', minutes(5));
    await hand(p, 'Pierwsza praca.', minutes(1));
    const list = (waiting: boolean) =>
      inTenant(p.tenant, async (ctx) => {
        const found = await listSubmissions(ctx, {
          courseId: p.courseId,
          waiting,
          page: 1,
          pageSize: 10,
        });
        return found.submissions.map(({ userId }) => userId);
      });
    expect(await list(true)).toEqual([p.userId, other.userId]);
    await grade(p, await latest(p), 10);
    await start(p).catch(() => undefined);
    expect(await list(true)).toEqual([other.userId]);
    expect(await list(false)).toEqual([other.userId, p.userId]);
    const waiting = () => inTenant(p.tenant, (ctx) => waitingWork(ctx));
    expect(await waiting()).toEqual([{ courseId: p.courseId, title: 'Pewność siebie', count: 1 }]);
    await inTenant(p.tenant, (ctx) => deleteLesson(ctx, bus, p.lessonId));
    expect(await waiting()).toEqual([]);
    expect(await list(false)).toEqual([]);
  });

  it('shows no work in progress', async () => {
    const p = await place();
    await start(p);
    const draft = await inTenant(p.tenant, ({ em }) => em.findOneOrFail(Submission, {}));
    expect(await inTenant(p.tenant, (ctx) => getSubmission(ctx, draft.id))).toBeNull();
    expect(await refusal(grade(p, draft.id, 10))).toMatchObject({ code: 'not-found' });
  });
});

describe('telling the team about new work', () => {
  it('sends the first at once and the next ones together, an hour later at the earliest', async () => {
    const tenant = randomUUID();
    const [courseId, lessonId, other] = [randomUUID(), randomUUID(), randomUUID()];
    const sent: NewWork[][] = [];
    const add = (lesson: string, now: Date) =>
      inTenant(tenant, (ctx) => addWorkAlert(ctx, bus, { courseId, lessonId: lesson }, now));
    const run = (now: Date) =>
      inTenant(tenant, (ctx) =>
        sendWorkAlerts(ctx, bus, (work) => Promise.resolve(void sent.push(work)), now),
      );
    const queued = () => announced.filter(({ name }) => name === 'assignments.work-alerts-due');

    await add(lessonId, NOW);
    expect(queued().at(-1)?.startAfter).toBeUndefined();
    await run(NOW);
    expect(sent).toEqual([[{ courseId, lessonId, count: 1 }]]);
    await add(lessonId, minutes(1));
    await add(other, minutes(2));
    await add(lessonId, minutes(3));
    expect(queued().at(-1)?.startAfter).toEqual(minutes(60));
    await run(minutes(10));
    expect(sent).toHaveLength(1);
    expect(queued().at(-1)?.startAfter).toEqual(minutes(60));
    await run(minutes(60));
    await run(minutes(61));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual([
      { courseId, lessonId, count: 2 },
      { courseId, lessonId: other, count: 1 },
    ]);
  });
});

describe('data', () => {
  it("exports all work, and a student's own with the file's name, and deletes it with its files", async () => {
    const p = await place();
    const fileId = await upload(p);
    await hand(p, '');
    await grade(p, await latest(p), 4, 'Dodaj liczby z kwartału.');
    const draftFile = await upload(p);
    const all = await inTenant(p.tenant, (ctx) => exportSubmissions(ctx));
    expect(all.map(({ status }) => status)).toEqual(['returned', 'draft']);
    const own = await inTenant(p.tenant, (ctx) => exportStudentSubmissions(ctx, p.userId));
    expect(own[0]).toMatchObject({ file: 'plan.pdf', comment: 'Dodaj liczby z kwartału.' });
    expect(await inTenant(p.tenant, (ctx) => exportStudentSubmissions(ctx, randomUUID()))).toEqual(
      [],
    );
    await inTenant(p.tenant, (ctx) => deleteStudentSubmissions(ctx, bus, p.userId));
    expect(await inTenant(p.tenant, (ctx) => exportSubmissions(ctx))).toEqual([]);
    for (const id of [fileId, draftFile]) {
      expect((await fileIn(p, id))?.status).toBe('discarded');
    }
  });

  it('is isolated between tenants', async () => {
    const owner = randomUUID();
    const ids = () => ({ courseId: randomUUID(), lessonId: randomUUID() });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Assignment,
      owner,
      makeData: () => ({ ...ids(), ...SETTINGS, revision: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Submission,
      owner,
      makeData: () => ({
        ...ids(),
        userId: randomUUID(),
        number: 1,
        status: 'waiting',
        text: 'Praca',
        message: '',
        points: 10,
        pass: 6,
        late: false,
        comment: '',
        uploads: 0,
        startedAt: NOW,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: AssignmentAllowance,
      owner,
      makeData: () => ({ lessonId: randomUUID(), userId: randomUUID(), attempts: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: WorkAlert,
      owner,
      makeData: () => ({ ...ids(), createdAt: NOW }),
    });
  });
});
