import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import type { TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { Enrolment, StudentActivity, activeStudents, recordActivity } from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [Enrolment, StudentActivity] });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

const DECEMBER = new Date('2026-12-04T12:00:00Z');
const JANUARY = new Date('2027-01-02T08:00:00Z');

const record = (tenantId: string, userId: string, now: Date) =>
  inTenant(tenantId, (ctx) => recordActivity(ctx, userId, now));
const active = (tenantId: string, month: string) =>
  inTenant(tenantId, (ctx) => activeStudents(ctx, month));

describe('monthly active students (ADR 0018)', () => {
  it('counts each student once a month, however often they come back', async () => {
    const tenant = randomUUID();
    const [anna, jan] = [randomUUID(), randomUUID()];

    await record(tenant, anna, DECEMBER);
    await record(tenant, anna, new Date('2026-12-30T23:59:59Z'));
    await record(tenant, jan, DECEMBER);
    await record(tenant, anna, JANUARY);

    expect(await active(tenant, '2026-12')).toBe(2);
    expect(await active(tenant, '2027-01')).toBe(1);
    expect(await active(tenant, '2026-11')).toBe(0);
  });

  it('counts a student of two platforms on each of them, and only there', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    const student = randomUUID();

    await record(first, student, DECEMBER);
    await record(second, student, DECEMBER);
    await record(first, randomUUID(), DECEMBER);

    expect(await active(first, '2026-12')).toBe(2);
    expect(await active(second, '2026-12')).toBe(1);
  });

  it('refuses a month or a user id it cannot read', async () => {
    const tenant = randomUUID();

    await expect(active(tenant, '2026-13')).rejects.toBeInstanceOf(ZodError);
    await expect(active(tenant, '12/2026')).rejects.toBeInstanceOf(ZodError);
    await expect(record(tenant, 'anna', DECEMBER)).rejects.toBeInstanceOf(ZodError);
  });
});
