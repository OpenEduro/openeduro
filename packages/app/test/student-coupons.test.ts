import { randomUUID } from 'node:crypto';
import { couponsModule, issuePersonalCoupon } from '@openeduro/coupons';
import {
  addLesson,
  addModule,
  archiveCourse,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { enrolStudent, enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import {
  createProduct,
  productsModule,
  setBundleItems,
  setProductStatus,
} from '@openeduro/products';
import {
  createEventBus,
  createRegistry,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { studentCoupons } from '../src/student-coupons';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0053: the codes a student was given, as the student area shows them.
let db: PlatformTestDatabase;
let bus: EventBus;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    productsModule,
    couponsModule,
  ]);
  bus = await createEventBus({ registry: db.registry, databaseUrl: db.appUrl });
});

afterAll(async () => {
  await bus?.close();
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

async function course(ctx: TenantContext, slug: string): Promise<string> {
  const id = await createCourse(ctx, usage, {
    title: `Kurs ${slug}`,
    slug,
    language: 'pl',
    start: 'empty',
  });
  const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
  await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
  await publishCourse(ctx, id);
  await setCoursePrice(ctx, id, { sale: 'on', currency: 'PLN', amount: 19_900 } as never);
  return id;
}

it('shows the student their codes with what each is for, and none that has nothing left to buy', async () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const now = new Date();
  const until = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

  await inTenant(tenantId, async (ctx) => {
    const first = await course(ctx, 'pierwszy');
    const gone = await course(ctx, 'archiwum');
    const owned = await course(ctx, 'mam');
    const tried = await course(ctx, 'probny');
    const bundle = await createProduct(ctx, usage, {
      kind: 'bundle',
      title: 'Pakiet',
      slug: 'pakiet',
      price: { amount: 79_700, currency: 'PLN', installments: 6 },
    });
    await setBundleItems(ctx, bundle, [
      { kind: 'course', refId: first },
      { kind: 'course', refId: tried },
    ]);
    await setProductStatus(ctx, bundle, 'active');
    await archiveCourse(ctx, gone);
    await enrolStudent(ctx, bus, { courseId: owned, userId, accessUntil: null, welcome: false });
    await enrolStudent(ctx, bus, {
      courseId: tried,
      userId,
      accessUntil: until(72),
      source: 'trial',
      welcome: false,
    });

    const give = (hours: number, ...items: { kind: 'course' | 'product'; refId: string }[]) =>
      issuePersonalCoupon(
        ctx,
        {
          userId,
          kind: 'percent',
          value: 20,
          endsAt: until(hours),
          appliesTo: items.length > 0 ? 'items' : 'all',
          items,
        },
        now,
      );
    const inCourse = (refId: string) => ({ kind: 'course' as const, refId });
    await give(48, inCourse(first), inCourse(gone), inCourse(owned));
    await give(36, { kind: 'product', refId: bundle });
    await give(24, inCourse(tried));
    await give(12);
    await give(6, inCourse(gone));
    await give(5, inCourse(owned));

    const later = new Date(now.getTime() + 1_000);
    expect(await studentCoupons(ctx, userId, later)).toMatchObject([
      { appliesTo: 'all', items: [], value: 20, kind: 'percent', endsAt: until(12) },
      // A course on trial is still one to buy.
      { items: [{ kind: 'course', title: 'Kurs probny', slug: 'probny' }] },
      { items: [{ kind: 'product', title: 'Pakiet', slug: 'pakiet' }] },
      { items: [{ kind: 'course', title: 'Kurs pierwszy', slug: 'pierwszy' }] },
    ]);
    expect(await studentCoupons(ctx, randomUUID(), later)).toEqual([]);
  });
});
