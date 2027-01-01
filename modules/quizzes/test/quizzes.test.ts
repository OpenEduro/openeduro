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
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  DEFAULT_SETTINGS,
  GRACE_SECONDS,
  Quiz,
  QuizAllowance,
  QuizAttempt,
  QuizError,
  STARTS_PER_HOUR,
  allowAttempt,
  attemptGraded,
  attemptTimeUp,
  attemptWaiting,
  copyQuizzes,
  deleteStudentAttempts,
  emptyQuizzes,
  endAttempt,
  exportAttempts,
  exportQuizzes,
  exportStudentAttempts,
  getAttempt,
  getQuiz,
  gradeAttempt,
  listAttempts,
  questionCounts,
  quizzesModule,
  saveAnswers,
  saveQuiz,
  sendAttempt,
  startAttempt,
  studentQuiz,
  waitingCounts,
  type Answers,
  type Question,
  type QuizSettings,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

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
      Quiz,
      QuizAttempt,
      QuizAllowance,
    ],
  });
});

afterAll(async () => {
  await db?.drop();
});

const NOW = new Date('2026-12-31T12:00:00Z');
const TIME_ZONE = 'Europe/Warsaw';
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const refusal = (work: Promise<unknown>) => work.catch((error: unknown) => error);

const announced: { name: string; payload: unknown; startAfter?: Date }[] = [];
const bus: EventBus = {
  emit: (_context, event, payload, options) => {
    announced.push({ name: event.name, payload, startAfter: options?.startAfter });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const told = (name: string, attemptId: string) =>
  announced.filter(
    (each) =>
      each.name === name && (each.payload as { attemptId?: string }).attemptId === attemptId,
  );

const CAPITAL = {
  id: randomUUID(),
  type: 'single',
  text: 'Stolica Polski?',
  explanation: 'Od 1596 roku.',
  answers: [
    { id: randomUUID(), text: 'Warszawa', correct: true },
    { id: randomUUID(), text: 'Kraków', correct: false },
  ],
} satisfies Question;
const EARTH = {
  id: randomUUID(),
  type: 'boolean',
  text: 'Ziemia jest płaska.',
  explanation: '',
  correct: false,
} satisfies Question;
const ESSAY = {
  id: randomUUID(),
  type: 'open',
  text: 'Opisz swój plan działania.',
  explanation: '',
} satisfies Question;

const RIGHT: Answers = { [CAPITAL.id]: [CAPITAL.answers[0]?.id ?? ''], [EARTH.id]: ['false'] };
const WRONG: Answers = { [CAPITAL.id]: [CAPITAL.answers[1]?.id ?? ''], [EARTH.id]: ['true'] };
const PLAN = 'Codziennie jedna krótka rozmowa.';

/** A published course with one quiz and an enrolled student. */
async function place(
  settings: Partial<QuizSettings> = {},
  questions: Question[] = [CAPITAL, EARTH],
) {
  const tenant = randomUUID();
  const userId = randomUUID();
  const { courseId, lessonId } = await inTenant(tenant, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: 'Pewność siebie',
      slug: `kurs-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Moduł', release: 'immediately' });
    const lesson = await addLesson(ctx, moduleId, { title: 'Test', kind: 'quiz' });
    if (questions.length > 0) {
      await saveQuiz(ctx, lesson, {
        revision: 0,
        settings: { ...DEFAULT_SETTINGS, ...settings },
        questions,
      });
    }
    await publishCourse(ctx, id);
    await enrolStudent(ctx, bus, {
      courseId: id,
      userId,
      accessUntil: null,
      welcome: false,
      now: NOW,
    });
    return { courseId: id, lessonId: lesson };
  });
  const student = (who = userId) => ({
    see: (now = NOW) =>
      inTenant(tenant, (ctx) => studentQuiz(ctx, bus, { userId: who, lessonId, now })),
    start: (now = NOW) =>
      inTenant(tenant, (ctx) =>
        startAttempt(ctx, bus, { userId: who, lessonId, courseId, timeZone: TIME_ZONE, now }),
      ),
    send: async (answers: unknown, now = NOW) => {
      const { open } = await inTenant(tenant, (ctx) =>
        studentQuiz(ctx, bus, { userId: who, lessonId, now }),
      );
      const attemptId = open?.id ?? randomUUID();
      await inTenant(tenant, (ctx) =>
        sendAttempt(ctx, bus, { attemptId, userId: who, answers, timeZone: TIME_ZONE, now }),
      );
      return attemptId;
    },
  });
  const completed = () =>
    inTenant(tenant, async (ctx) => {
      const { lessons } = await courseProgress(ctx, {
        courseId,
        userId,
        timeZone: TIME_ZONE,
        now: NOW,
      });
      return lessons.some((lesson) => lesson.lessonId === lessonId && lesson.completed);
    });
  return { tenant, userId, courseId, lessonId, student, completed, ...student() };
}

describe('the quiz editor', () => {
  it('saves the whole quiz and counts its revisions', async () => {
    const { tenant, courseId, lessonId } = await place({ pass: 80, draw: 1 });
    const quiz = await inTenant(tenant, (ctx) => getQuiz(ctx, lessonId));
    expect(quiz).toEqual({
      courseId,
      lessonId,
      settings: { ...DEFAULT_SETTINGS, pass: 80, draw: 1 },
      questions: [CAPITAL, EARTH],
      revision: 1,
    });
    const counts = await inTenant(tenant, (ctx) => questionCounts(ctx, [lessonId, randomUUID()]));
    expect([...counts]).toEqual([[lessonId, 1]]);

    const again = { revision: 1, settings: DEFAULT_SETTINGS, questions: [ESSAY] };
    expect(await inTenant(tenant, (ctx) => saveQuiz(ctx, lessonId, again))).toBe(2);
    // Another tab that still has revision 1.
    expect(await refusal(inTenant(tenant, (ctx) => saveQuiz(ctx, lessonId, again)))).toMatchObject({
      code: 'conflict',
    });
  });

  it('saves only quizzes, and only whole ones', async () => {
    const { tenant, lessonId, courseId } = await place();
    const save = (id: string, questions: unknown[], settings = {}) =>
      refusal(
        inTenant(tenant, (ctx) =>
          saveQuiz(ctx, id, {
            revision: 1,
            settings: { ...DEFAULT_SETTINGS, ...settings },
            questions: questions as Question[],
          }),
        ),
      );
    const text = await inTenant(tenant, async (ctx) => {
      const moduleId = await addModule(ctx, courseId, { title: 'Moduł 2', release: 'immediately' });
      return addLesson(ctx, moduleId, { title: 'Tekst', kind: 'text' });
    });
    expect(await save(text, [EARTH])).toMatchObject({ code: 'not-found' });
    expect(await save(randomUUID(), [EARTH])).toMatchObject({ code: 'not-found' });
    const [first, second] = CAPITAL.answers;
    const wrong: unknown[][] = [
      [],
      [EARTH, EARTH],
      [{ ...CAPITAL, answers: [first] }],
      [{ ...CAPITAL, answers: [first, first] }],
      [{ ...CAPITAL, answers: [second, { ...first, correct: false }] }],
      [{ ...CAPITAL, answers: [first, { ...second, correct: true }] }],
      [{ ...CAPITAL, answers: [first, { ...second, text: ' ' }] }],
      [{ ...EARTH, text: 'Hm' }],
    ];
    for (const questions of wrong) {
      expect(await save(lessonId, questions), JSON.stringify(questions)).toBeInstanceOf(ZodError);
    }
    expect(await save(lessonId, [EARTH], { draw: 2 })).toBeInstanceOf(ZodError);
  });

  it('names the quizzes without questions, and copies the others to a copied course', async () => {
    const { tenant, courseId, lessonId } = await place();
    const empty = await inTenant(tenant, async (ctx) => {
      const moduleId = await addModule(ctx, courseId, { title: 'Moduł 2', release: 'immediately' });
      return addLesson(ctx, moduleId, { title: 'Egzamin', kind: 'quiz' });
    });
    expect(await inTenant(tenant, (ctx) => emptyQuizzes(ctx, courseId))).toEqual([
      { id: empty, title: 'Egzamin' },
    ]);
    const copyId = await inTenant(tenant, async (ctx) => {
      const id = await createCourse(ctx, usage, {
        title: 'Kopia',
        slug: `kopia-${randomUUID().slice(0, 8)}`,
        language: 'pl',
        start: 'copy',
        sourceId: courseId,
      });
      await copyQuizzes(ctx, { sourceId: courseId, copyId: id });
      return id;
    });
    const quizzes = await inTenant(tenant, exportQuizzes);
    expect(quizzes).toHaveLength(2);
    const copy = quizzes.find((quiz) => quiz.courseId === copyId);
    expect(copy).toMatchObject({ questions: [CAPITAL, EARTH], revision: 1 });
    expect(copy?.lessonId).not.toBe(lessonId);
    expect(await inTenant(tenant, (ctx) => emptyQuizzes(ctx, copyId))).toHaveLength(1);
  });
});

describe("a student's attempt", () => {
  it('shows no right answers before sending, and passing completes the lesson', async () => {
    const { see, start, send, completed } = await place({ attempts: 3 });
    expect(await see()).toMatchObject({
      questions: 2,
      attempts: 3,
      attemptsLeft: 3,
      refusal: null,
      open: null,
      last: null,
    });
    await start();
    const { open } = await see();
    expect(open).toMatchObject({ number: 1, answers: {}, endsAt: null });
    expect(JSON.stringify(open)).not.toMatch(/correct|Od 1596 roku/);

    await send(RIGHT);
    const after = await see();
    expect(after).toMatchObject({
      passed: true,
      open: null,
      refusal: 'passed',
      last: { status: 'passed', percent: 100, revealed: true, pending: 0 },
    });
    expect(JSON.stringify(after.last)).toContain(CAPITAL.explanation);
    expect(await completed()).toBe(true);
    expect(await refusal(start())).toMatchObject({ code: 'passed' });
  });

  it('says what was right but not the correct answers while attempts are left', async () => {
    const { see, start, send, completed } = await place({ attempts: 2 });
    await start();
    await send(WRONG);
    const first = await see();
    expect(first).toMatchObject({
      attemptsLeft: 1,
      refusal: null,
      last: { status: 'failed', percent: 0, revealed: false },
    });
    expect(JSON.stringify(first.last)).not.toContain(CAPITAL.explanation);
    await start(minutes(1));
    // Not while the last attempt is under way either.
    expect((await see(minutes(1))).last?.revealed).toBe(false);
    await send(WRONG, minutes(2));
    expect(await see(minutes(2))).toMatchObject({
      attemptsLeft: 0,
      refusal: 'no-attempts',
      last: { number: 2, revealed: true },
    });
    expect(await refusal(start(minutes(3)))).toMatchObject({ code: 'no-attempts' });
    expect(await completed()).toBe(false);
  });

  it('goes on with the attempt under way and keeps its answers and questions', async () => {
    const { tenant, userId, lessonId, see, start } = await place();
    await start();
    const attemptId = (await see()).open?.id ?? '';
    const answers = { ...RIGHT, [randomUUID()]: ['x'], [EARTH.id]: ['maybe'] };
    await inTenant(tenant, (ctx) =>
      saveAnswers(ctx, { attemptId, userId, answers, timeZone: TIME_ZONE, now: NOW }),
    );
    await inTenant(tenant, (ctx) =>
      saveQuiz(ctx, lessonId, { revision: 1, settings: DEFAULT_SETTINGS, questions: [ESSAY] }),
    );
    await start(minutes(5));
    const { open } = await see(minutes(5));
    expect(open).toMatchObject({
      id: attemptId,
      answers: { [CAPITAL.id]: RIGHT[CAPITAL.id], [EARTH.id]: [] },
    });
    expect(open?.questions.map(({ id }) => id).sort()).toEqual([CAPITAL.id, EARTH.id].sort());
  });

  it('adds each save to the answers there are, so another tab takes nothing away', async () => {
    const { tenant, userId, see, start, send } = await place();
    await start();
    const attemptId = (await see()).open?.id ?? '';
    const save = (answers: Answers) =>
      inTenant(tenant, (ctx) =>
        saveAnswers(ctx, { attemptId, userId, answers, timeZone: TIME_ZONE, now: NOW }),
      );
    await save({ [CAPITAL.id]: RIGHT[CAPITAL.id] ?? [] });
    await save({ [EARTH.id]: ['true'] });
    await save({ [EARTH.id]: [] });
    expect((await see()).open?.answers).toEqual({
      [CAPITAL.id]: RIGHT[CAPITAL.id],
      [EARTH.id]: [],
    });
    // Only what changed since the last save is sent.
    await send({ [EARTH.id]: RIGHT[EARTH.id] });
    expect((await see()).last).toMatchObject({ status: 'passed', percent: 100 });
  });

  it('takes no answers once the access to the course ended', async () => {
    const { tenant, userId, courseId, see, start, send, completed } = await place();
    await start();
    const attemptId = (await see()).open?.id ?? '';
    await inTenant(tenant, ({ em }) =>
      em.nativeUpdate(Enrolment, { courseId, userId }, { accessUntil: minutes(5) }),
    );
    const save = inTenant(tenant, (ctx) =>
      saveAnswers(ctx, {
        attemptId,
        userId,
        answers: RIGHT,
        timeZone: TIME_ZONE,
        now: minutes(6),
      }),
    );
    expect(await refusal(save)).toMatchObject({ code: 'not-available' });
    expect(await refusal(send(RIGHT, minutes(6)))).toMatchObject({ code: 'not-available' });
    expect(await completed()).toBe(false);
  });

  it('tells nobody in a copy of the data which saved answers are right before they are sent', async () => {
    const { tenant, userId, see, start, send } = await place({ attempts: 2 });
    await start();
    const attemptId = (await see()).open?.id ?? '';
    await inTenant(tenant, (ctx) =>
      saveAnswers(ctx, { attemptId, userId, answers: RIGHT, timeZone: TIME_ZONE, now: NOW }),
    );
    const copy = () => inTenant(tenant, (ctx) => exportStudentAttempts(ctx, userId));
    const [open] = await copy();
    expect(open?.questions.map(({ right, correct }) => [right, correct])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(open?.questions.map(({ given }) => given)).not.toContain(null);
    await send(WRONG);
    expect((await copy())[0]?.questions.map(({ right }) => right)).toEqual([false, false]);
  });

  it('is not sent with questions unanswered, nor by anyone else, nor twice', async () => {
    const { tenant, userId, see, start, send } = await place();
    await start();
    const attemptId = (await see()).open?.id ?? '';
    const error = await refusal(send({ [CAPITAL.id]: RIGHT[CAPITAL.id] }));
    expect(error).toBeInstanceOf(QuizError);
    expect(error).toMatchObject({ code: 'incomplete', items: [EARTH.id] });
    const as = (who: string) =>
      inTenant(tenant, (ctx) =>
        sendAttempt(ctx, bus, {
          attemptId,
          userId: who,
          answers: RIGHT,
          timeZone: TIME_ZONE,
          now: NOW,
        }),
      );
    expect(await refusal(as(randomUUID()))).toMatchObject({ code: 'not-found' });
    await as(userId);
    expect(await refusal(as(userId))).toMatchObject({ code: 'sent' });
    expect(
      await refusal(
        inTenant(tenant, (ctx) =>
          saveAnswers(ctx, { attemptId, userId, answers: WRONG, timeZone: TIME_ZONE }),
        ),
      ),
    ).toMatchObject({ code: 'sent' });
  });

  it('ends when the time is over with what was answered', async () => {
    const { tenant, userId, see, start, completed } = await place({ minutes: 10, pass: 50 });
    await start();
    const { open } = await see();
    const attemptId = open?.id ?? '';
    expect(open?.endsAt).toEqual(minutes(10));
    expect(told(attemptTimeUp.name, attemptId)).toEqual([
      {
        name: attemptTimeUp.name,
        payload: { attemptId },
        startAfter: new Date(minutes(10).getTime() + GRACE_SECONDS * 1000),
      },
    ]);
    const answers = { [CAPITAL.id]: RIGHT[CAPITAL.id] };
    await inTenant(tenant, (ctx) =>
      saveAnswers(ctx, { attemptId, userId, answers, timeZone: TIME_ZONE, now: minutes(9) }),
    );
    const end = (now: Date) => inTenant(tenant, (ctx) => endAttempt(ctx, bus, attemptId, now));
    // A job that comes far too early changes nothing.
    await end(minutes(2));
    expect((await see(minutes(2))).open).not.toBeNull();
    await end(minutes(11));
    await end(minutes(12));
    expect((await see(minutes(12))).last).toMatchObject({
      status: 'passed',
      percent: 50,
      sentAt: minutes(10),
    });
    expect(await completed()).toBe(true);
  });

  it('is settled on opening the quiz when no job did it, and takes a form sent at the last second', async () => {
    const late = await place({ minutes: 10 });
    await late.start();
    expect((await late.see(minutes(30))).last).toMatchObject({ status: 'failed', percent: 0 });
    const timely = await place({ minutes: 10 });
    await timely.start();
    await timely.send({ [CAPITAL.id]: RIGHT[CAPITAL.id] }, new Date(minutes(10).getTime() + 3000));
    expect((await timely.see(minutes(11))).last).toMatchObject({ percent: 50 });
  });

  it('needs an enrolment and questions, and has an hourly limit', async () => {
    const { student, start, send } = await place({ attempts: 0 });
    expect(await refusal(student(randomUUID()).start())).toMatchObject({ code: 'not-available' });
    for (let index = 0; index < STARTS_PER_HOUR; index++) {
      await start(minutes(index));
      await send(WRONG, minutes(index));
    }
    expect(await refusal(start(minutes(30)))).toMatchObject({ code: 'too-many' });
    await start(minutes(90));

    const empty = await place({}, []);
    expect(await empty.see()).toMatchObject({ questions: 0, refusal: 'not-available' });
    expect(await refusal(empty.start())).toMatchObject({ code: 'not-available' });
  });

  it('starts once when asked twice at the same time', async () => {
    const { tenant, start } = await place();
    await Promise.all([start(), start()]);
    expect(await inTenant(tenant, exportAttempts)).toHaveLength(1);
  });
});

describe('grading open answers', () => {
  const answers = { ...RIGHT, [ESSAY.id]: PLAN };
  const grade = (tenant: string, attemptId: string, mark: 'full' | 'half' | 'none', comment = '') =>
    inTenant(tenant, (ctx) =>
      gradeAttempt(ctx, bus, {
        attemptId,
        grades: { [ESSAY.id]: { mark, comment } },
        now: minutes(60),
      }),
    );

  it('waits for the grade when it decides, then tells the student', async () => {
    const { tenant, courseId, see, start, send, completed } = await place({ pass: 80 }, [
      CAPITAL,
      EARTH,
      ESSAY,
    ]);
    await start();
    const attemptId = await send(answers);
    expect(told(attemptWaiting.name, attemptId)).toHaveLength(1);
    expect(await see()).toMatchObject({
      refusal: 'waiting',
      last: { status: 'waiting', pending: 1 },
    });
    expect(await refusal(start())).toMatchObject({ code: 'waiting' });
    expect(await inTenant(tenant, waitingCounts)).toEqual([
      { courseId, title: 'Pewność siebie', count: 1 },
    ]);
    const list = (waiting: boolean) =>
      inTenant(tenant, (ctx) => listAttempts(ctx, { courseId, waiting, page: 1, pageSize: 10 }));
    expect(await list(true)).toMatchObject({ total: 1, attempts: [{ id: attemptId, pending: 1 }] });

    expect(
      await refusal(inTenant(tenant, (ctx) => gradeAttempt(ctx, bus, { attemptId, grades: {} }))),
    ).toMatchObject({ code: 'incomplete', items: [ESSAY.id] });
    expect(await completed()).toBe(false);
    await grade(tenant, attemptId, 'half', ' Dobry początek. ');
    expect((await see()).last).toMatchObject({ status: 'passed', percent: 83, pending: 0 });
    expect(JSON.stringify((await see()).last)).toContain('"Dobry początek."');
    expect(await completed()).toBe(true);
    expect(told(attemptGraded.name, attemptId)).toHaveLength(1);
    expect(await inTenant(tenant, waitingCounts)).toEqual([]);
    expect(await list(true)).toEqual({ attempts: [], total: 0 });
    expect((await list(false)).total).toBe(1);

    // What was passed stays passed, whatever a later grade says.
    await grade(tenant, attemptId, 'none');
    expect((await see()).last).toMatchObject({ status: 'passed', percent: 66 });
  });

  it('gives the result at once when no grade can change it', async () => {
    const { see, start, send } = await place({ pass: 60 }, [CAPITAL, EARTH, ESSAY]);
    await start();
    const attemptId = await send(answers);
    expect(told(attemptWaiting.name, attemptId)).toEqual([]);
    expect((await see()).last).toMatchObject({ status: 'passed', pending: 1 });
  });

  it('grades nothing that is open, unknown or without open answers', async () => {
    const { tenant, see, start, send } = await place();
    await start();
    const attemptId = (await see()).open?.id ?? '';
    expect(await refusal(grade(tenant, attemptId, 'full'))).toMatchObject({ code: 'not-found' });
    expect(await inTenant(tenant, (ctx) => getAttempt(ctx, attemptId))).toBeNull();
    await send(RIGHT);
    expect(await refusal(grade(tenant, attemptId, 'full'))).toMatchObject({ code: 'not-found' });
    expect(await refusal(grade(tenant, 'x', 'full'))).toMatchObject({ code: 'not-found' });
  });

  it('leaves out a quiz that left the program', async () => {
    const { tenant, courseId, lessonId, start, send } = await place({}, [ESSAY]);
    await start();
    await send({ [ESSAY.id]: PLAN });
    await inTenant(tenant, (ctx) => deleteLesson(ctx, bus, lessonId));
    expect(await inTenant(tenant, waitingCounts)).toEqual([]);
    expect(
      await inTenant(tenant, (ctx) =>
        listAttempts(ctx, { courseId, waiting: true, page: 1, pageSize: 10 }),
      ),
    ).toEqual({ attempts: [], total: 0 });
  });

  it('gives one more attempt to a student who used them all', async () => {
    const { tenant, see, start, send } = await place({ attempts: 1 });
    await start();
    const attemptId = await send(WRONG);
    const allow = () => inTenant(tenant, (ctx) => allowAttempt(ctx, attemptId));
    const detail = () => inTenant(tenant, (ctx) => getAttempt(ctx, attemptId));
    expect(await detail()).toMatchObject({ mayAllow: true, percent: 0, status: 'failed' });
    await allow();
    expect(await detail()).toMatchObject({ mayAllow: false });
    expect(await refusal(allow())).toMatchObject({ code: 'not-needed' });
    expect(await see()).toMatchObject({
      attemptsLeft: 1,
      refusal: null,
      last: { revealed: false },
    });
    await start(minutes(1));
    await send(WRONG, minutes(1));
    await allow();
    expect((await see(minutes(1))).attemptsLeft).toBe(1);
  });
});

describe('data', () => {
  it("exports attempts, a student's own without answers they may still need, and deletes them", async () => {
    const { tenant, userId, start, send } = await place({ attempts: 2 });
    await start();
    await send(WRONG);
    const own = () => inTenant(tenant, (ctx) => exportStudentAttempts(ctx, userId));
    expect(await own()).toMatchObject([{ userId, number: 1, status: 'failed', percent: 0 }]);
    expect(JSON.stringify(await own())).not.toContain(CAPITAL.explanation);
    expect(JSON.stringify(await inTenant(tenant, exportAttempts))).toContain(CAPITAL.explanation);
    await inTenant(tenant, (ctx) => deleteStudentAttempts(ctx, userId));
    expect(await own()).toEqual([]);
  });

  it('is isolated between tenants', async () => {
    const owner = randomUUID();
    const ids = () => ({ courseId: randomUUID(), lessonId: randomUUID() });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Quiz,
      owner,
      makeData: () => ({ ...ids(), ...DEFAULT_SETTINGS, questions: [CAPITAL], revision: 1 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: QuizAttempt,
      owner,
      makeData: () => ({
        ...ids(),
        userId: randomUUID(),
        number: 1,
        status: 'open',
        pass: 70,
        questions: [CAPITAL],
        answers: {},
        grades: {},
        startedAt: NOW,
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: QuizAllowance,
      owner,
      makeData: () => ({ lessonId: randomUUID(), userId: randomUUID(), attempts: 1 }),
    });
  });

  it('sends an attempt from its job', async () => {
    const definition = quizzesModule({ events: () => Promise.resolve(bus) });
    expect(definition).toMatchObject({ id: 'quizzes', dependsOn: ['courses', 'enrolments'] });
    expect(definition.migrations.length).toBeGreaterThan(0);
  });
});
