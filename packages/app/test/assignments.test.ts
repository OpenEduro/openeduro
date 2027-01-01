import { randomUUID } from 'node:crypto';
import { certificatesModule } from '@openeduro/certificates';
import {
  DEFAULT_SETTINGS,
  Submission,
  assignmentsModule,
  gradeSubmission,
  saveAssignment,
  submissionGraded,
  submissionSent,
  submitWork,
  workAlertsDue,
} from '@openeduro/assignments';
import { addLesson, addModule, coursesModule, publishCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { EmailMessage, StudentEmail } from '@openeduro/email';
import { enrolStudent, enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import {
  DEFAULT_SETTINGS as QUIZ_DEFAULTS,
  QuizAttempt,
  attemptWaiting,
  quizzesModule,
  saveQuiz,
  sendAttempt,
  startAttempt,
} from '@openeduro/quizzes';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { workNoticeModule } from '../src/assignments';
import { createCourseWithTasks } from '../src/course-tasks';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0056: the emails about work, the student's after a grade and the team's about what to grade.

type NoticeAuth = ReturnType<Parameters<typeof workNoticeModule>[0]['auth']>;

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));
const emitted: string[] = [];
const bus: EventBus = {
  emit: (_context, event) => {
    emitted.push(event.name);
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
const studentMail: StudentEmail[] = [];
const teamMail: EmailMessage[] = [];
const auth = {
  sendToStudent: ({ brand, build }: Parameters<NoticeAuth['sendToStudent']>[0]) => {
    const email = build({
      locale: 'pl',
      to: 'marta@example.com',
      name: 'Marta',
      origin: 'https://anna.example.com',
      brand: { platform: 'Akademia Anny', color: '#C2410C', seller: null, ...brand },
    } as Parameters<typeof build>[0]);
    studentMail.push(email as StudentEmail);
    return Promise.resolve(true);
  },
  sendToTeam: ({ build }: Parameters<NoticeAuth['sendToTeam']>[0]) => {
    teamMail.push(
      build({
        locale: 'pl',
        to: 'anna@example.com',
        platform: 'Akademia Anny',
        origin: 'https://panel.example.com',
      } as Parameters<typeof build>[0]),
    );
    return Promise.resolve();
  },
} as unknown as NoticeAuth;
const notices = workNoticeModule({ auth: () => auth, events: () => Promise.resolve(bus) });

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
    quizzesModule({ events: () => Promise.resolve(bus) }),
    assignmentsModule({ storage: testStorage }),
  ]);
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(() => {
  emitted.length = 0;
  studentMail.length = 0;
  teamMail.length = 0;
});

/** A published course with an assignment and a quiz with an open question, and its student. */
async function course({ notify }: { notify: boolean }) {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const inTenant = <T>(work: (ctx: TenantContext) => Promise<T>) =>
    withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
  const hear = (event: { name: string }, payload: object) =>
    inTenant(async (ctx) => {
      const listener = notices.listens.find((each) => each.event.name === event.name);
      await listener?.handle(payload, ctx);
    });
  const question = {
    id: randomUUID(),
    type: 'open',
    text: 'Opisz plan.',
    explanation: '',
  } as const;
  const ids = await inTenant(async (ctx) => {
    const courseId = await createCourseWithTasks(ctx, usage, {
      title: 'Kurs',
      slug: 'kurs',
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, courseId, { title: 'Moduł', release: 'immediately' });
    const lessonId = await addLesson(ctx, moduleId, { title: 'Plan', kind: 'assignment' });
    await saveAssignment(ctx, lessonId, {
      ...DEFAULT_SETTINGS,
      revision: 0,
      instructions: 'Napisz plan na najbliższy tydzień.',
      forms: ['text'],
      notify,
    });
    const quizId = await addLesson(ctx, moduleId, { title: 'Egzamin', kind: 'quiz' });
    await saveQuiz(ctx, quizId, {
      revision: 0,
      settings: { ...QUIZ_DEFAULTS, notify },
      questions: [question],
    });
    await publishCourse(ctx, courseId);
    await enrolStudent(ctx, bus, { courseId, userId, accessUntil: null, welcome: false });
    return { courseId, lessonId, quizId };
  });
  const place = { userId, courseId: ids.courseId, timeZone: 'UTC' };
  const submit = async (): Promise<string> => {
    await inTenant((ctx) =>
      submitWork(ctx, bus, { ...place, lessonId: ids.lessonId, text: 'Mój plan', message: '' }),
    );
    return inTenant(async ({ em }) => {
      const [latest] = await em.find(Submission, { userId }, { orderBy: { number: 'desc' } });
      return latest?.id ?? '';
    });
  };
  const sendQuiz = async (): Promise<string> => {
    await inTenant((ctx) => startAttempt(ctx, bus, { ...place, lessonId: ids.quizId }));
    return inTenant(async (ctx) => {
      const attempt = await ctx.em.findOneOrFail(QuizAttempt, { userId });
      const answers = { [question.id]: 'Jedna rozmowa dziennie.' };
      await sendAttempt(ctx, bus, { attemptId: attempt.id, userId, answers, timeZone: 'UTC' });
      return attempt.id;
    });
  };
  const grade = (submissionId: string, score: number, comment: string) =>
    inTenant((ctx) => gradeSubmission(ctx, bus, { submissionId, score, comment }));
  return { ...ids, hear, submit, sendQuiz, grade };
}

describe('the student’s email after a grade', () => {
  it('tells the points, the comment and the attempts left', async () => {
    const { lessonId, hear, submit, grade } = await course({ notify: true });
    const submissionId = await submit();
    // Unknown, or not graded yet: nothing to tell.
    await hear(submissionGraded, { submissionId: randomUUID() });
    await hear(submissionGraded, { submissionId });
    expect(studentMail).toEqual([]);

    await grade(submissionId, 4, 'Dodaj liczby do planu.');
    await hear(submissionGraded, { submissionId });
    expect(studentMail).toHaveLength(1);
    expect(studentMail[0]?.subject).toBe('Zadanie „Plan”: do poprawy');
    expect(studentMail[0]?.text).toContain('Dodaj liczby do planu.');
    expect(studentMail[0]?.text).toContain('Masz jeszcze 1 podejście.');
    expect(studentMail[0]?.text).toContain(
      `https://anna.example.com/learn/courses/kurs/lessons/${lessonId}`,
    );

    await hear(submissionGraded, { submissionId });
    const second = await submit();
    await grade(second, 2, 'Nadal brakuje liczb.');
    await hear(submissionGraded, { submissionId: second });
    expect(studentMail.at(-1)?.subject).toBe('Zadanie „Plan”: niezaliczone');
  });
});

describe('the team’s email about new work', () => {
  it('tells of assignments and quizzes together, without names, once', async () => {
    const { courseId, hear, submit, sendQuiz } = await course({ notify: true });
    await hear(submissionSent, { submissionId: await submit() });
    await hear(attemptWaiting, { attemptId: await sendQuiz() });
    expect(emitted.filter((name) => name === workAlertsDue.name)).toHaveLength(2);
    await hear(workAlertsDue, {});
    await hear(workAlertsDue, {});
    expect(teamMail).toHaveLength(1);
    expect(teamMail[0]?.subject).toBe('2 nowe prace do oceny (Akademia Anny)');
    expect(teamMail[0]?.text).toContain('Plan (Kurs): 1');
    expect(teamMail[0]?.text).toContain('Egzamin (Kurs): 1');
    expect(teamMail[0]?.text).toContain(
      `https://panel.example.com/admin/courses/${courseId}/grading?kind=assignments`,
    );
    expect(teamMail[0]?.text).not.toContain('Marta');
  });

  it('is not sent for work that did not ask for it', async () => {
    const { hear, submit, sendQuiz } = await course({ notify: false });
    await hear(submissionSent, { submissionId: await submit() });
    await hear(attemptWaiting, { attemptId: await sendQuiz() });
    await hear(workAlertsDue, {});
    expect(emitted).not.toContain(workAlertsDue.name);
    expect(teamMail).toEqual([]);
  });
});
