import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import {
  FUNNEL_NAME_MAX_LENGTH,
  NOTICE_BUTTON_MAX_LENGTH,
  NOTICE_TITLE_MAX_LENGTH,
  STEP_ID_MAX_LENGTH,
  type FunnelDefinition,
  type NoticeLink,
  type FunnelRunStatus,
} from './rules';

const id = () =>
  p
    .uuid()
    .primary()
    .onCreate(() => randomUUID());

/** A funnel (ADR 0046): its draft as the editor saved it, and which version people enter. */
export const Funnel = defineEntity({
  name: 'Funnel',
  tableName: 'funnel',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    name: p.string().length(FUNNEL_NAME_MAX_LENGTH),
    /** The name as search compares it (`searchKey`). */
    searchKey: p.string().length(FUNNEL_NAME_MAX_LENGTH),
    draft: p.json<FunnelDefinition>(),
    /** Counts the draft's saves, so a save from a stale editor is refused. */
    revision: p.integer(),
    draftSavedAt: p.datetime(),
    publishedVersionId: p.uuid().nullable(),
    publishedAt: p.datetime().nullable(),
    publishedRevision: p.integer().nullable(),
    /** People who got the entry's item before this do not enter, e.g. when its email is sent to them again. */
    firstPublishedAt: p.datetime().nullable(),
    /** What lets people into the published version (`entryKeys`), to find the funnels an event opens. */
    entryKeys: p.array().$type<string[]>().default([]),
    pausedAt: p.datetime().nullable(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
  },
});

/** A published version: people finish the one they entered. */
export const FunnelVersion = defineEntity({
  name: 'FunnelVersion',
  tableName: 'funnel_version',
  ...tenantScoped,
  uniques: [{ properties: ['funnel', 'number'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    funnel: () => p.manyToOne(Funnel).deleteRule('cascade'),
    number: p.integer(),
    definition: p.json<FunnelDefinition>(),
    createdAt: p.datetime(),
  },
});

/** One person's way through a funnel, once per funnel. The person is a Better Auth user, by id only. */
export const FunnelRun = defineEntity({
  name: 'FunnelRun',
  tableName: 'funnel_run',
  ...tenantScoped,
  uniques: [{ properties: ['funnel', 'userId'] }],
  indexes: [{ properties: ['tenantId', 'userId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    funnel: () => p.manyToOne(Funnel).deleteRule('cascade'),
    version: () => p.manyToOne(FunnelVersion).deleteRule('cascade').index(),
    userId: p.uuid(),
    status: p.string().$type<FunnelRunStatus>().length(10),
    /** The step they stand at; null once they left. */
    stepId: p.string().length(STEP_ID_MAX_LENGTH).nullable(),
    /** Steps taken: a queued job names the one it is for, so it never moves the person twice. */
    steps: p.integer(),
    /** When the step lets them go on by itself. */
    dueAt: p.datetime().nullable(),
    enteredAt: p.datetime(),
    finishedAt: p.datetime().nullable(),
  },
});

/**
 * What a funnel told one person (ADR 0054), as the creator wrote it: the person's name goes in when it is shown. It
 * stays when its funnel is deleted, as the email's link to withdraw the consent names it.
 */
export const FunnelNotice = defineEntity({
  name: 'FunnelNotice',
  tableName: 'funnel_notice',
  ...tenantScoped,
  indexes: [{ properties: ['tenantId', 'userId'] }],
  properties: {
    id: id(),
    ...tenantProperties,
    userId: p.uuid(),
    title: p.string().length(NOTICE_TITLE_MAX_LENGTH),
    text: p.text(),
    linkKind: p.string().$type<NoticeLink['kind']>().length(10).nullable(),
    linkId: p.uuid().nullable(),
    button: p.string().length(NOTICE_BUTTON_MAX_LENGTH),
    createdAt: p.datetime(),
    /** When the person put it away. */
    closedAt: p.datetime().nullable(),
    /** When it was handed over to be emailed; null for the student area only. */
    emailedAt: p.datetime().nullable(),
  },
});

/** What the creator wants to know about a person (ADR 0054); kept until the next email to the team was sent. */
export const FunnelAlert = defineEntity({
  name: 'FunnelAlert',
  tableName: 'funnel_alert',
  ...tenantScoped,
  properties: {
    id: id(),
    ...tenantProperties,
    userId: p.uuid(),
    text: p.text(),
    createdAt: p.datetime(),
    sentAt: p.datetime().nullable(),
  },
});
