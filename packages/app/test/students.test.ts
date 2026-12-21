import { randomUUID } from 'node:crypto';
import { createAuth, type Auth, type EmailMessage } from '@openeduro/auth';
import { addLesson, addModule, coursesModule, createCourse } from '@openeduro/courses';
import { withDatabase, testAppUrl } from '@openeduro/testing';
import { withTenant } from '@openeduro/db';
import { enrolmentsModule, getEnrolment, studentEnrolled } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { testStorage } from '@openeduro/files/testing';
import {
  organizationModule,
  saveBrand,
  saveLocaleSettings,
  saveSeller,
} from '@openeduro/organization';
import { createRegistry, usageGate, type EventBus } from '@openeduro/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProduct,
  grantProductAccess,
  productAccessGranted,
  productsModule,
} from '@openeduro/products';
import { studentBrand } from '../src/student-brand';
import { addStudentToCourse, productWelcomeModule, studentWelcomeModule } from '../src/students';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 2.3a (mockup CourseStudents, "Dodaj kursanta"; ADR 0028): the creator adds a student by email; the student
// gets a welcome email with a sign-in link from the worker.

let db: PlatformTestDatabase;
let auth: Auth;
const outbox: EmailMessage[] = [];
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    studentWelcomeModule({ auth: () => auth }),
    productsModule,
    productWelcomeModule({ auth: () => auth }),
  ]);
  auth = createAuth({
    databaseUrl: withDatabase(testAppUrl(), db.dbName),
    baseURL: 'http://localhost:3000',
    platformDomain: 'localhost:3000',
    secret: 'test-secret-that-is-at-least-32-characters-long',
    email: { send: async (message) => void outbox.push(message) },
    organizationPolicy: () => true,
  });
});

afterAll(async () => {
  await auth?.close();
  await db?.drop();
});

/** Records events instead of queueing them, like the bus would. */
function recordingBus(): EventBus & { emitted: { name: string; payload: unknown }[] } {
  const emitted: { name: string; payload: unknown }[] = [];
  return {
    emitted,
    emit: (_context, event, payload) => {
      emitted.push({ name: event.name, payload });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

async function platformWithCourse(): Promise<{ tenantId: string; courseId: string }> {
  const { user } = await auth.api.signUpEmail({
    body: {
      name: 'Anna Kowalska',
      email: `owner-${randomUUID()}@example.com`,
      password: 'Correct horse 42',
    },
  });
  const organization = await auth.api.createOrganization({
    body: { name: 'Akademia Anny', slug: `s${randomUUID().slice(0, 8)}`, userId: user.id },
  });
  const tenantId = organization?.id ?? '';
  const courseId = await withTenant(db.orm, tenantId, async (em) => {
    const context = { em, tenantId };
    await saveLocaleSettings(context, { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' });
    const id = await createCourse(context, usage, {
      title: 'Pewność siebie w pracy',
      slug: `kurs-${randomUUID().slice(0, 8)}`,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(context, id, { title: 'Start', release: 'immediately' });
    await addLesson(context, moduleId, { title: 'Powitanie', kind: 'video' });
    return id;
  });
  return { tenantId, courseId };
}

const services = (events: EventBus) => ({ auth, orm: db.orm, events });

describe('adding a student to a course', () => {
  it('makes the person a student of the platform and enrols them', async () => {
    const { tenantId, courseId } = await platformWithCourse();
    const bus = recordingBus();
    const email = `julia-${randomUUID()}@example.com`;

    const added = await addStudentToCourse(services(bus), tenantId, {
      courseId,
      email,
      accessUntil: null,
      welcome: true,
    });

    expect(added).not.toHaveProperty('created');
    expect(await auth.memberRole(tenantId, added.userId)).toBe('student');
    const enrolment = await withTenant(db.orm, tenantId, (em) =>
      getEnrolment({ em, tenantId }, added.enrolmentId),
    );
    expect(enrolment).toMatchObject({ courseId, userId: added.userId, accessUntil: null });
    expect(bus.emitted).toEqual([
      { name: studentEnrolled.name, payload: { enrolmentId: added.enrolmentId, welcome: true } },
    ]);
  });

  it("passes on the course's refusals (e.g. a student already on it) without enrolling twice", async () => {
    const { tenantId, courseId } = await platformWithCourse();
    const email = `julia-${randomUUID()}@example.com`;
    const input = { courseId, email, accessUntil: null, welcome: false };
    await addStudentToCourse(services(recordingBus()), tenantId, input);

    await expect(
      addStudentToCourse(services(recordingBus()), tenantId, input),
    ).rejects.toMatchObject({ code: 'already-enrolled' });
  });
});

describe('the welcome email job', () => {
  it("emails the student the course, the access and a sign-in link on the platform's address", async () => {
    const { tenantId, courseId } = await platformWithCourse();
    const email = `julia-${randomUUID()}@example.com`;
    const added = await addStudentToCourse(services(recordingBus()), tenantId, {
      courseId,
      email,
      accessUntil: new Date('2027-03-31T22:30:00Z'),
      welcome: true,
    });
    const job = db.registry
      .listenersOf(studentEnrolled.name)
      .find((entry) => entry.moduleId === 'student-welcome');
    if (!job) throw new Error('No welcome job');
    expect(job.listener.delivery).toBe('job');

    await withTenant(db.orm, tenantId, (em) =>
      job.listener.handle({ enrolmentId: added.enrolmentId, welcome: true }, { em, tenantId }),
    );
    await withTenant(db.orm, tenantId, (em) =>
      job.listener.handle({ enrolmentId: added.enrolmentId, welcome: false }, { em, tenantId }),
    );

    const sent = outbox.filter((message) => message.to === email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('Masz dostęp: Pewność siebie w pracy');
    // The end of the access in the platform's time zone: 1 April in Warsaw.
    expect(sent[0]?.text).toContain('01.04.2027');
    expect(sent[0]?.text).toMatch(
      /http:\/\/s[0-9a-f]{8}\.localhost:3000\/api\/auth\/magic-link\/verify/,
    );
  });
});

describe('the product access email job (PLAN 3 products)', () => {
  it('emails the student the product and a sign-in link to download it', async () => {
    const { tenantId } = await platformWithCourse();
    const email = `ola-${randomUUID()}@example.com`;
    const { userId } = await auth.ensureStudent(tenantId, email);
    const bus = recordingBus();
    await withTenant(db.orm, tenantId, async (em) => {
      const ctx = { em, tenantId };
      const productId = await createProduct(ctx, usageGate(createRegistry([])), {
        kind: 'file',
        title: 'Ebook 30 dni',
        slug: `ebook-${randomUUID().slice(0, 8)}`,
      });
      await grantProductAccess(ctx, bus, { productId, userId });
    });
    const job = db.registry
      .listenersOf(productAccessGranted.name)
      .find((entry) => entry.moduleId === 'product-welcome');
    if (!job) throw new Error('No product welcome job');
    expect(job.listener.delivery).toBe('job');
    const granted = bus.emitted.find(({ name }) => name === productAccessGranted.name);

    await withTenant(db.orm, tenantId, (em) =>
      job.listener.handle(granted?.payload, { em, tenantId }),
    );

    const sent = outbox.filter((message) => message.to === email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.subject).toBe('Masz dostęp: Ebook 30 dni');
    expect(sent[0]?.text).toContain('Pobierz pliki');
  });
});

describe("the platform's brand in its students' emails (ADR 0036)", () => {
  const SELLER = {
    kind: 'private' as const,
    name: 'Anna Kowalska',
    street: 'ul. Przykładowa 1',
    postalCode: '00-001',
    city: 'Warszawa',
  };

  it('reads the brand colour and the seller of the platform, or the default accent and no seller', async () => {
    const { tenantId } = await platformWithCourse();
    const before = await withTenant(db.orm, tenantId, (em) => studentBrand({ em, tenantId }));
    await withTenant(db.orm, tenantId, async (em) => {
      await saveBrand({ em, tenantId }, { brandColor: '#0F766E' });
      await saveSeller({ em, tenantId }, SELLER);
    });
    const after = await withTenant(db.orm, tenantId, (em) => studentBrand({ em, tenantId }));

    expect(before).toEqual({ color: '#C2410C', seller: null });
    expect(after).toEqual({
      color: '#0F766E',
      seller: {
        name: 'Anna Kowalska',
        street: 'ul. Przykładowa 1',
        postalCode: '00-001',
        city: 'Warszawa',
      },
    });
  });

  it("sends the welcome job's email in the platform's brand", async () => {
    const { tenantId, courseId } = await platformWithCourse();
    await withTenant(db.orm, tenantId, async (em) => {
      await saveBrand({ em, tenantId }, { brandColor: '#0F766E' });
      await saveSeller({ em, tenantId }, SELLER);
    });
    const email = `ewa-${randomUUID()}@example.com`;
    const added = await addStudentToCourse(services(recordingBus()), tenantId, {
      courseId,
      email,
      accessUntil: null,
      welcome: true,
    });
    const job = db.registry
      .listenersOf(studentEnrolled.name)
      .find((entry) => entry.moduleId === 'student-welcome');
    if (!job) throw new Error('No welcome job');

    await withTenant(db.orm, tenantId, (em) =>
      job.listener.handle({ enrolmentId: added.enrolmentId, welcome: true }, { em, tenantId }),
    );

    const [sent] = outbox.filter((message) => message.to === email);
    expect(sent?.html).toContain('background:#0F766E;color:#FFFFFF');
    expect(sent?.html).toContain('Anna Kowalska · ');
  });
});
