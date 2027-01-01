import { certificatesModule } from '@openeduro/certificates';
import { randomUUID } from 'node:crypto';
import { addLesson, addModule, coursesModule, publishCourse } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { StudentEmail } from '@openeduro/email';
import { enrolStudent, enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import {
  DEFAULT_SETTINGS,
  QuizAttempt,
  gradeAttempt,
  quizzesModule,
  saveQuiz,
  sendAttempt,
  startAttempt,
} from '@openeduro/quizzes';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConfirmationAuth } from '../src/order-confirmation';
import { createCourseWithTasks } from '../src/course-tasks';
import { quizNoticeModule } from '../src/quizzes';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0055: the email after a grade.

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));
const bus: EventBus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };
const outbox: StudentEmail[] = [];
const auth: ConfirmationAuth = {
  sendToStudent: ({ brand, build }) => {
    const email = build({
      locale: 'pl',
      to: 'marta@example.com',
      name: 'Marta',
      origin: 'https://anna.example.com',
      brand: { platform: 'Akademia Anny', color: '#C2410C', seller: null, ...brand },
    } as Parameters<typeof build>[0]);
    outbox.push(email as StudentEmail);
    return Promise.resolve(true);
  },
} as ConfirmationAuth;

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
    quizzesModule({ events: () => Promise.resolve(bus) }),
  ]);
});

afterAll(async () => {
  await db?.drop();
});

describe('the email after a grade', () => {
  it('tells the result, and that another attempt is possible', async () => {
    const tenantId = randomUUID();
    const userId = randomUUID();
    const question = { id: randomUUID(), type: 'open', text: 'Opisz plan.', explanation: '' };
    const inTenant = <T>(work: (ctx: TenantContext) => Promise<T>) =>
      withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
    const attemptId = randomUUID();
    const listener = quizNoticeModule({
      auth: () => auth,
      events: () => Promise.resolve(bus),
    }).listens[0];
    const tell = (id: string) =>
      inTenant((ctx) => Promise.resolve(listener?.handle({ attemptId: id }, ctx)));

    const lessonId = await inTenant(async (ctx) => {
      const courseId = await createCourseWithTasks(ctx, usage, {
        title: 'Kurs',
        slug: 'kurs',
        language: 'pl',
        start: 'empty',
      });
      const moduleId = await addModule(ctx, courseId, { title: 'Moduł', release: 'immediately' });
      const lesson = await addLesson(ctx, moduleId, { title: 'Egzamin', kind: 'quiz' });
      await saveQuiz(ctx, lesson, {
        revision: 0,
        settings: { ...DEFAULT_SETTINGS, attempts: 2 },
        questions: [question as { id: string; type: 'open'; text: string; explanation: string }],
      });
      await publishCourse(ctx, courseId);
      await enrolStudent(ctx, bus, { courseId, userId, accessUntil: null, welcome: false });
      await startAttempt(ctx, bus, { userId, lessonId: lesson, courseId, timeZone: 'UTC' });
      return lesson;
    });
    const [attempt] = await inTenant(async ({ em }) =>
      (await em.find(QuizAttempt, { userId })).map((row) => row.id),
    );
    const id = attempt ?? '';
    await inTenant(async (ctx) => {
      const answers = { [question.id]: 'Codziennie jedna rozmowa.' };
      await sendAttempt(ctx, bus, { attemptId: id, userId, answers, timeZone: 'UTC' });
    });
    // Unknown, or still waiting: nothing to tell.
    await tell(attemptId);
    await tell(id);
    expect(outbox).toEqual([]);

    await inTenant((ctx) =>
      gradeAttempt(ctx, bus, {
        attemptId: id,
        grades: { [question.id]: { mark: 'half', comment: 'Dodaj liczby.' } },
      }),
    );
    await tell(id);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.subject).toBe('Quiz „Egzamin”: niezaliczony');
    expect(outbox[0]?.text).toContain('Dodaj liczby.');
    expect(outbox[0]?.text).toContain('Możesz spróbować jeszcze raz.');
    expect(outbox[0]?.text).toContain(
      `https://anna.example.com/learn/courses/kurs/lessons/${lessonId}`,
    );
  });
});
