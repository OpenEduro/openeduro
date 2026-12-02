import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/** One interface text a tenant changed or added, for one language (ADR 0011). */
export const MessageOverride = defineEntity({
  name: 'MessageOverride',
  tableName: 'i18n_message_override',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'locale', 'namespace', 'key'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    locale: p.string().length(16),
    namespace: p.string().length(64),
    key: p.string().length(200),
    value: p.text(),
  },
});
