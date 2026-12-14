import { randomUUID } from 'node:crypto';
import type { MikroORM } from '@mikro-orm/postgresql';
import {
  Course,
  CourseLesson,
  CourseLessonFile,
  CourseModule,
  createCourse,
} from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import { StoredFile } from '@openeduro/files';
import { createRegistry, usageGate, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll } from 'vitest';
import {
  CatalogView,
  Product,
  ProductAccess,
  ProductBundleItem,
  ProductFile,
  ProductFreeClaim,
  createProduct,
  type NewProductInput,
} from '../src/index';

// The open-source app: no provider, so the gate allows everything (ADR 0018).
export const usage = usageGate(createRegistry([]));

/** A fresh database for the test file, with the products' tables and those of the modules they read. */
export function productsDatabase() {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({
      entities: [
        Course,
        CourseModule,
        CourseLesson,
        CourseLessonFile,
        StoredFile,
        Product,
        ProductFile,
        ProductBundleItem,
        ProductAccess,
        ProductFreeClaim,
        CatalogView,
      ],
    });
  });
  afterAll(async () => {
    await db?.drop();
  });
  const orm = (): MikroORM => {
    if (!db) throw new Error('The test database is not ready');
    return db.orm;
  };
  const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
    withTenant(orm(), tenantId, (em) => work({ em, tenantId }));
  return { orm, inTenant };
}

export interface RecordingBus extends EventBus {
  emitted: { name: string; payload: unknown }[];
}

/** Records events instead of queueing their jobs. */
export function recordingBus(): RecordingBus {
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

/** A file of the platform as the files module leaves it: ready and uploaded for products unless said otherwise. */
export async function storedFile(
  { em, tenantId }: TenantContext,
  { purpose = 'product', status = 'ready', name = 'poradnik.pdf' } = {},
): Promise<string> {
  const file = em.create(StoredFile, {
    tenantId,
    purpose,
    name,
    contentType: purpose === 'image' ? 'image/webp' : 'application/pdf',
    size: 10,
    status,
  });
  await em.flush();
  return file.id;
}

export const uniqueSlug = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

/** A draft course of the platform. */
export function course(ctx: TenantContext): Promise<string> {
  return createCourse(ctx, usage, {
    title: 'Pewność siebie',
    slug: uniqueSlug('kurs'),
    language: 'pl',
    start: 'empty',
  });
}

/** A draft product of the platform, with a unique address. */
export function product(
  ctx: TenantContext,
  fields: Partial<NewProductInput> & Pick<NewProductInput, 'kind'>,
): Promise<string> {
  return createProduct(ctx, usage, { title: 'Planner', slug: uniqueSlug('produkt'), ...fields });
}

export const PLN = (amount: number) => ({ amount, currency: 'PLN' }) as const;
