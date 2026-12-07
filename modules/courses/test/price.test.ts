import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseModule,
  coursePrice,
  createCourse,
  setCoursePrice,
} from '../src/index';

let db: TestDatabase;
const usage = usageGate(createRegistry([]));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [Course, CourseModule, CourseLesson, CourseLessonFile],
  });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const newCourse = (tenantId: string, slug: string) =>
  inTenant(tenantId, (ctx) =>
    createCourse(ctx, usage, { title: 'Pewność siebie', slug, language: 'pl', start: 'empty' }),
  );

describe('course prices (PLAN 3, ADR 0030)', () => {
  it('sells a course at a price, with a compare-at price and installments, or not at all', async () => {
    const tenant = randomUUID();
    const id = await newCourse(tenant, 'kurs');
    expect(await inTenant(tenant, (ctx) => coursePrice(ctx, id))).toMatchObject({
      courseId: id,
      title: 'Pewność siebie',
      slug: 'kurs',
      visibility: 'public',
      price: null,
    });

    await inTenant(tenant, (ctx) =>
      setCoursePrice(ctx, id, {
        sale: 'on',
        amount: 49_700,
        currency: 'PLN',
        compareAt: 69_700,
        installments: 3,
      }),
    );
    expect((await inTenant(tenant, (ctx) => coursePrice(ctx, id)))?.price).toEqual({
      amount: 49_700,
      currency: 'PLN',
      compareAt: 69_700,
      installments: 3,
    });

    await inTenant(tenant, (ctx) => setCoursePrice(ctx, id, { sale: 'off' }));
    expect((await inTenant(tenant, (ctx) => coursePrice(ctx, id)))?.price).toBeNull();
  });

  it('takes any amount the column holds (the payment provider sets its own limits), refusing a compare-at price not above it', async () => {
    const tenant = randomUUID();
    const id = await newCourse(tenant, 'kurs');
    const price = (fields: Record<string, unknown>) =>
      inTenant(tenant, (ctx) =>
        setCoursePrice(ctx, id, {
          sale: 'on',
          amount: 10_000,
          currency: 'PLN',
          ...fields,
        } as never),
      );
    for (const fields of [
      { amount: 0 },
      { amount: 2_147_483_648 },
      { compareAt: 10_000 },
      { installments: 1 },
      { installments: 13 },
      { currency: 'USD' },
    ]) {
      await expect(price(fields)).rejects.toBeInstanceOf(ZodError);
    }
    // No minimum or maximum of the app's own (ADR 0032).
    for (const fields of [
      { amount: 1 },
      { amount: 1, currency: 'EUR' },
      { amount: 2_147_483_647 },
      { amount: 1000, installments: 12 },
    ]) {
      await expect(price(fields)).resolves.toBeUndefined();
    }
  });

  it('answers null for another platform’s course or an id that is none', async () => {
    const tenant = randomUUID();
    const id = await newCourse(tenant, 'kurs');
    expect(await inTenant(randomUUID(), (ctx) => coursePrice(ctx, id))).toBeNull();
    expect(await inTenant(tenant, (ctx) => coursePrice(ctx, 'nope'))).toBeNull();
  });
});
