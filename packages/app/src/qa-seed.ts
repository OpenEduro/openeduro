import type { MikroORM } from '@mikro-orm/postgresql';
import type { Auth } from '@openeduro/auth';
import {
  addLesson,
  addModule,
  createCourse,
  listCourses,
  publishCourse,
  saveLessonContent,
  setCoursePrice,
  updateLesson,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent } from '@openeduro/enrolments';
import type { FileStorage } from '@openeduro/files';
import {
  getProfile,
  isSetUp,
  saveAbout,
  saveBrand,
  saveLocaleSettings,
} from '@openeduro/organization';
import type { EventBus, TenantContext, UsageGate } from '@openeduro/platform';
import { lessonDocument, seedAkademiaCatalog } from './qa-catalog';
import { QA } from './qa-data';
import { ensureStudentAccount, seedAll } from './seed';

export { QA } from './qa-data';

// `pnpm db:seed:qa` (docs/test-cases/regression.md): on top of `pnpm db:seed`, the data the manual test cases start
// from. Akademia Anny gets its catalog, students and pages; a second platform, Studio Bartka, gets its own course and
// student for the cross-platform cases. Seeding again finds each platform's first course and adds nothing.

export interface QaServices {
  /** Must allow a second organization: the open-source default allows one (the CLI passes its own policy). */
  auth: Auth;
  orm: MikroORM;
  events: EventBus;
  storage: FileStorage;
  usage: UsageGate;
}

export interface QaSeedResult {
  /** Whether this run created Akademia Anny's catalog. */
  created: boolean;
  tenants: { akademia: string; studio: string };
}

type Account = (typeof QA.accounts)[number];

function account(email: string): Account {
  const found = QA.accounts.find((row) => row.email === email);
  if (!found) throw new Error(`No QA account ${email}`);
  return found;
}

const student = (auth: Auth, organizationId: string, email: string) =>
  ensureStudentAccount(auth, organizationId, { ...account(email), password: QA.password });

async function hasCourse(ctx: TenantContext, slug: string): Promise<boolean> {
  const { courses } = await listCourses(ctx, { page: 1, pageSize: 100 });
  return courses.some((course) => course.slug === slug);
}

/** Bartek, verified, and his platform Studio Bartka. Only fills in what is missing. */
async function ensureStudio(auth: Auth): Promise<string> {
  const ctx = await auth.$context;
  const owner = account('bartek@example.com');
  const existing = await ctx.internalAdapter.findUserByEmail(owner.email);
  const user =
    existing?.user ??
    (
      await auth.api.signUpEmail({
        body: { name: owner.name, email: owner.email, password: QA.password },
      })
    ).user;
  if (!user.emailVerified) await ctx.internalAdapter.updateUser(user.id, { emailVerified: true });
  const found = await ctx.adapter.findOne<{ id: string }>({
    model: 'organization',
    where: [{ field: 'slug', value: QA.studio.slug }],
  });
  const organization =
    found ?? (await auth.api.createOrganization({ body: { ...QA.studio, userId: user.id } }));
  if (!organization) throw new Error('Could not create Studio Bartka');
  return organization.id;
}

/** Studio Bartka: a finished onboarding, one published course and Karolina enrolled in it. */
async function seedStudioCatalog(
  ctx: TenantContext,
  { events, usage }: QaServices,
  karolina: string,
): Promise<void> {
  const profile = await getProfile(ctx);
  if (!isSetUp(profile)) {
    await saveAbout(ctx, { role: 'trainer', offers: ['courses'], origin: 'new' });
    await saveLocaleSettings(ctx, { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' });
  }
  if (!profile.brandColor) await saveBrand(ctx, { brandColor: '#6D28D9' });
  const course = await createCourse(ctx, usage, {
    start: 'empty',
    title: 'Kurs Bartka',
    slug: 'kurs-bartka',
    language: 'pl',
  });
  const module = await addModule(ctx, course, { title: 'Moduł 1', release: 'immediately' });
  const lesson = await addLesson(ctx, module, { title: 'Lekcja Bartka', kind: 'text' });
  await updateLesson(ctx, lesson, {
    title: 'Lekcja Bartka',
    kind: 'text',
    completion: 'button',
    freePreview: false,
    release: 'immediately',
  });
  await saveLessonContent(ctx, lesson, {
    revision: 0,
    document: lessonDocument('Lekcja Bartka', ['Ta lekcja należy do innej platformy.']),
  });
  await setCoursePrice(ctx, course, { sale: 'on', amount: 15_000, currency: 'PLN' });
  await publishCourse(ctx, course);
  await enrolStudent(ctx, events, {
    courseId: course,
    userId: karolina,
    accessUntil: null,
    welcome: false,
  });
}

export async function seedQa(services: QaServices, now: Date = new Date()): Promise<QaSeedResult> {
  const { auth, orm } = services;
  const { organizationId: akademia } = await seedAll(auth, orm);
  const people = {
    tomasz: await student(auth, akademia, 'tomasz@example.com'),
    ewa: await student(auth, akademia, 'ewa@example.com'),
    ola: await student(auth, akademia, 'ola@example.com'),
  };
  await student(auth, akademia, 'jan@example.com');
  const studio = await ensureStudio(auth);
  const karolina = await student(auth, studio, 'karolina@example.com');

  const created = await withTenant(orm, akademia, async (em) => {
    const ctx = { em, tenantId: akademia };
    if (await hasCourse(ctx, 'nawyki-w-30-dni')) return false;
    await seedAkademiaCatalog(ctx, services, people, now);
    return true;
  });
  await withTenant(orm, studio, async (em) => {
    const ctx = { em, tenantId: studio };
    if (!(await hasCourse(ctx, 'kurs-bartka'))) await seedStudioCatalog(ctx, services, karolina);
  });
  return { created, tenants: { akademia, studio } };
}
