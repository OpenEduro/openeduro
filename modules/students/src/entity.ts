import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/**
 * What the creator records about a student (mockup StudentDetail): tags and a private note. The student (a Better
 * Auth user) is referenced by id only; no name or email is stored here (ADR 0028).
 */
export const StudentProfile = defineEntity({
  name: 'StudentProfile',
  tableName: 'student_profile',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'userId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    userId: p.uuid(),
    tags: p.json<string[]>(),
    note: p.string().length(1000),
  },
});

/** A CSV import (ADR 0038): what it gives access to and how far it got. A platform keeps its last one only. */
export const StudentImport = defineEntity({
  name: 'StudentImport',
  tableName: 'student_import',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    /** `course` or `product` with its id and title at the time; null gives no access. */
    targetKind: p.string().length(16).nullable(),
    targetId: p.uuid().nullable(),
    targetTitle: p.string().length(200).nullable(),
    welcome: p.boolean(),
    total: p.integer(),
    startedAt: p.datetime(),
    /** The last batch's time: an import that stopped moving no longer holds back another. */
    movedAt: p.datetime(),
    finishedAt: p.datetime().nullable(),
  },
});

/**
 * A row of an import's file. Its personal data goes once the row is done; a refused row keeps it for the report,
 * until the creator closes the report or starts another import.
 */
export const StudentImportRow = defineEntity({
  name: 'StudentImportRow',
  tableName: 'student_import_row',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    import: () => p.manyToOne(StudentImport).deleteRule('cascade').index(),
    line: p.integer(),
    email: p.string().length(254).nullable(),
    name: p.string().length(80).nullable(),
    tags: p.json<string[]>().nullable(),
    /** `waiting`, `added`, `updated` or `refused`. */
    status: p.string().length(16),
    reason: p.string().length(32).nullable(),
    /** The access the row opened (an enrolment or a product access), to email once every access is open. */
    accessId: p.uuid().nullable(),
  },
});
