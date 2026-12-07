import { randomUUID } from 'node:crypto';
import {
  addLesson,
  addModule,
  coursesModule,
  createCourse,
  publishCourse,
  setCoursePrice,
  updateCourseSettings,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saleItems } from '../src/catalog';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// PLAN 3 products (ADR 0032): the cart keeps ids only; the catalog says what each is sold for now.
let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    // Courses depend on video; nothing here plays one.
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
  ]);
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

/** A course of the platform: published unless asked otherwise, sold at a price when one is given. */
async function course(
  tenantId: string,
  slug: string,
  { published = true, price }: { published?: boolean; price?: Record<string, unknown> } = {},
): Promise<string> {
  return inTenant(tenantId, async (ctx) => {
    const id = await createCourse(ctx, usage, {
      title: `Kurs ${slug}`,
      slug,
      language: 'pl',
      start: 'empty',
    });
    const moduleId = await addModule(ctx, id, { title: 'Start', release: 'immediately' });
    await addLesson(ctx, moduleId, { title: 'Powitanie', kind: 'video' });
    if (published) await publishCourse(ctx, id);
    if (price) await setCoursePrice(ctx, id, { sale: 'on', currency: 'PLN', ...price } as never);
    return id;
  });
}

describe('the catalog of a cart (PLAN 3, ADR 0032)', () => {
  it('prices a course for sale as it is now, and leaves out what is not for sale', async () => {
    const tenantId = randomUUID();
    const sold = await course(tenantId, 'sprzedawany', {
      price: { amount: 49_700, installments: 3 },
    });
    const free = await course(tenantId, 'bez-ceny');
    const draft = await course(tenantId, 'szkic', { published: false, price: { amount: 100 } });
    const hidden = await course(tenantId, 'prywatny', { price: { amount: 100 } });
    await inTenant(tenantId, (ctx) =>
      updateCourseSettings(ctx, hidden, {
        slug: 'prywatny',
        visibility: 'private',
        access: 'lifetime',
        prerequisiteCourseId: null,
        capacity: null,
      }),
    );
    const unknown = randomUUID();

    const cart = await inTenant(tenantId, (ctx) =>
      saleItems(ctx, [
        { kind: 'course', id: sold },
        { kind: 'course', id: free },
        { kind: 'course', id: draft },
        { kind: 'course', id: hidden },
        { kind: 'course', id: unknown },
        { kind: 'course', id: 'not-an-id' },
      ]),
    );

    expect(cart.items).toEqual([
      {
        kind: 'course',
        refId: sold,
        title: 'Kurs sprzedawany',
        amount: 49_700,
        currency: 'PLN',
        installments: 3,
      },
    ]);
    expect(cart.unavailable).toEqual([
      { kind: 'course', id: free },
      { kind: 'course', id: draft },
      { kind: 'course', id: hidden },
      { kind: 'course', id: unknown },
      { kind: 'course', id: 'not-an-id' },
    ]);
    // The price is read again each time: a change shows at once.
    await inTenant(tenantId, (ctx) =>
      setCoursePrice(ctx, sold, { sale: 'on', amount: 59_700, currency: 'PLN' }),
    );
    const again = await inTenant(tenantId, (ctx) => saleItems(ctx, [{ kind: 'course', id: sold }]));
    expect(again.items[0]).toMatchObject({ amount: 59_700, installments: null });
    // Another platform's course is not this platform's to sell.
    expect(
      (await inTenant(randomUUID(), (ctx) => saleItems(ctx, [{ kind: 'course', id: sold }]))).items,
    ).toEqual([]);
  });
});
