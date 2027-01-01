import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/** A course's certificate settings (mockup CertificateEditor, ADR 0057). The course is referenced by id only. */
export const CertificateTemplateSettings = defineEntity({
  name: 'CertificateTemplateSettings',
  tableName: 'certificate_settings',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'courseId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    enabled: p.boolean(),
    template: p.string().length(16),
    heading: p.string().length(60),
    issuer: p.string().length(80),
    signer: p.string().length(80),
    prefix: p.string().length(12),
    /** Null without an end. */
    validMonths: p.integer().nullable(),
    /** `auto` once the course is completed, or `manual`. */
    issuing: p.string().length(8),
    /** Counts the saves, so a save from a stale form is refused. */
    revision: p.integer(),
  },
});

/** The last number given under a prefix in a year: numbers leave no gaps and never come back (D6). */
export const CertificateCounter = defineEntity({
  name: 'CertificateCounter',
  tableName: 'certificate_counter',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'prefix', 'year'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    prefix: p.string().length(12),
    year: p.string().length(4),
    last: p.integer(),
  },
});

/** One issued certificate. It keeps everything it shows, so no later change of the course or its settings alters it. */
export const Certificate = defineEntity({
  name: 'Certificate',
  tableName: 'certificate',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'number'] }, { properties: ['tenantId', 'code'] }],
  indexes: [{ properties: ['tenantId', 'courseId', 'userId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    userId: p.uuid().index(),
    number: p.string().length(32),
    /** Random, in the link and the QR code. */
    code: p.string().length(32),
    name: p.string().length(100),
    /** The name and the number as the search compares them. */
    searchKey: p.string().length(160),
    courseTitle: p.string().length(200),
    /** The course's language: the certificate's own texts are in it. */
    language: p.string().length(8),
    template: p.string().length(16),
    color: p.string().length(7),
    heading: p.string().length(60),
    issuer: p.string().length(80),
    signer: p.string().length(80),
    issuedAt: p.datetime(),
    /** `YYYY-MM-DD` in the platform's time zone, as on the certificate. */
    issuedOn: p.string().length(10),
    /** Its last valid day; null without an end. */
    expiresOn: p.string().length(10).nullable(),
    revokedAt: p.datetime().nullable(),
    revokeReason: p.string().length(16).nullable(),
    revokeNote: p.text(),
  },
});

/** A student who is to get a certificate once they have given their name (D3). */
export const CertificateWait = defineEntity({
  name: 'CertificateWait',
  tableName: 'certificate_wait',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'courseId', 'userId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    courseId: p.uuid(),
    userId: p.uuid().index(),
  },
});
