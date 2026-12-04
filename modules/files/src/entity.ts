import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import { FILE_NAME_MAX_LENGTH } from './rules';

/**
 * A file in storage (ADR 0024), at `tenants/<tenant>/<purpose>/<id>`. It is `pending` until its upload is complete,
 * `ready` once checked, and `discarded` until a background job deletes it from storage.
 */
export const StoredFile = defineEntity({
  name: 'StoredFile',
  tableName: 'stored_file',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    purpose: p.string().length(16),
    name: p.string().length(FILE_NAME_MAX_LENGTH),
    contentType: p.string().length(100),
    /** Bytes, as announced before the upload and checked against storage after it. */
    size: p.bigint('number'),
    status: p.string().length(16),
    /** The storage's multipart upload while it is open. */
    uploadId: p.text().nullable(),
    /** A logo's size in pixels. */
    width: p.integer().nullable(),
    height: p.integer().nullable(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});
