import { randomUUID } from 'node:crypto';
import { certificatesModule, getCourseCertificate } from '@openeduro/certificates';
import { coursesModule, getCourse, hasCourses } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule, saveLocaleSettings } from '@openeduro/organization';
import {
  createRegistry,
  usageGate,
  UsageLimitReached,
  type TenantContext,
} from '@openeduro/platform';
import { refusingUsageGate } from '@openeduro/platform/testing';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFirstCourse } from '../src/first-course';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// The onboarding's "Pierwszy kurs" step (ADR 0014; PLAN 2.3c): a course from a template or empty,
// named by the creator, its address from the name and its language from the platform's.

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    certificatesModule,
  ]);
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const FROM = { issuer: 'Akademia Anny', signer: 'Anna Kowalska' };

async function platform(locale: 'pl' | 'en'): Promise<string> {
  const tenantId = randomUUID();
  await inTenant(tenantId, (ctx) =>
    saveLocaleSettings(ctx, { locale, currency: 'EUR', timeZone: 'Europe/Warsaw' }),
  );
  return tenantId;
}

describe('the first course from onboarding (ADR 0014, PLAN 2.3c)', () => {
  it('starts a "Kurs wideo" course in the platform’s language, addressed by its name', async () => {
    const tenant = await platform('en');

    const id = await inTenant(tenant, (ctx) =>
      createFirstCourse(ctx, usage, { start: 'video', title: '  Confident at work ' }, FROM),
    );

    const course = await inTenant(tenant, (ctx) => getCourse(ctx, id));
    expect(course).toMatchObject({
      title: 'Confident at work',
      slug: 'confident-at-work',
      language: 'en',
      status: 'draft',
    });
    expect(course?.modules.map((module) => module.title)).toEqual([
      'Introduction',
      'Main part',
      'Wrap-up',
    ]);
  });

  it('starts a course with an exam and its certificate switched on (ADR 0057)', async () => {
    const tenant = await platform('pl');
    await inTenant(tenant, async (ctx) => {
      const input = { start: 'certificate', title: 'Pewność siebie w pracy' } as const;
      const id = await createFirstCourse(ctx, usage, input, FROM);
      const course = await getCourse(ctx, id);
      expect(course?.modules.at(-1)?.lessons).toMatchObject([
        { title: 'Egzamin końcowy', kind: 'quiz' },
      ]);
      expect(await getCourseCertificate(ctx, id)).toMatchObject({
        settings: {
          enabled: true,
          issuing: 'auto',
          heading: 'Pewność siebie w pracy',
          prefix: 'PSP',
          ...FROM,
        },
      });
    });
  });

  it('starts an empty course, numbering the address when the platform has it already', async () => {
    const tenant = await platform('pl');

    const first = await inTenant(tenant, (ctx) =>
      createFirstCourse(ctx, usage, { start: 'empty', title: 'Pewność siebie' }, FROM),
    );
    const second = await inTenant(tenant, (ctx) =>
      createFirstCourse(ctx, usage, { start: 'empty', title: 'Pewność siebie' }, FROM),
    );

    const [a, b] = await inTenant(tenant, async (ctx) => [
      await getCourse(ctx, first),
      await getCourse(ctx, second),
    ]);
    expect(a).toMatchObject({ slug: 'pewnosc-siebie', language: 'pl', modules: [] });
    expect(b?.slug).toBe('pewnosc-siebie-2');
  });

  it('numbers the address of a course sent twice at once instead of refusing the second', async () => {
    const tenant = await platform('pl');
    const input = { start: 'empty', title: 'Dwa razy' } as const;
    let created!: () => void;
    const firstCreated = new Promise<void>((resolve) => {
      created = resolve;
    });

    // The first transaction has created its course but not committed yet when the second one starts.
    const first = inTenant(tenant, async (ctx) => {
      const id = await createFirstCourse(ctx, usage, input, FROM);
      created();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return id;
    });
    await firstCreated;
    const second = inTenant(tenant, (ctx) => createFirstCourse(ctx, usage, input, FROM));

    const ids = await Promise.all([first, second]);
    const slugs = await inTenant(tenant, async (ctx) =>
      Promise.all(ids.map(async (id) => (await getCourse(ctx, id))?.slug)),
    );
    expect(slugs).toEqual(['dwa-razy', 'dwa-razy-2']);
  });

  it('asks the usage gate first and creates nothing when it refuses (ADR 0018)', async () => {
    const tenant = await platform('pl');

    const refused = await inTenant(tenant, (ctx) =>
      createFirstCourse(
        ctx,
        refusingUsageGate({ used: 1, limit: 1 }),
        { start: 'video', title: 'Kurs' },
        FROM,
      ),
    ).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(UsageLimitReached);
    expect(await inTenant(tenant, (ctx) => hasCourses(ctx))).toBe(false);
  });

  it('refuses a name of fewer than 3 or more than 120 characters, and any other start', async () => {
    const tenant = await platform('pl');

    for (const input of [
      { start: 'empty', title: ' ab ' },
      { start: 'empty', title: 'a'.repeat(121) },
      { start: 'copy', title: 'Kopia kursu' },
    ]) {
      await expect(
        inTenant(tenant, (ctx) => createFirstCourse(ctx, usage, input as never, FROM)),
      ).rejects.toMatchObject({ name: 'ZodError' });
    }
    expect(await inTenant(tenant, (ctx) => hasCourses(ctx))).toBe(false);
  });
});
