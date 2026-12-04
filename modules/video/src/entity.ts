import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { tenantProperties, tenantScoped } from '@openeduro/db';

/** Where the platform's new videos go (mockup SettingsVideo); without a row, the installation's storage. */
export const VideoSettings = defineEntity({
  name: 'VideoSettings',
  tableName: 'video_settings',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    provider: p.string().length(16),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * The platform's own account at a provider (ADR 0025: one Bunny library per platform). Its keys are sealed with
 * ENCRYPTION_KEY; it stays when the platform switches provider, so earlier videos keep playing.
 */
export const VideoAccount = defineEntity({
  name: 'VideoAccount',
  tableName: 'video_account',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'provider'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    provider: p.string().length(16),
    libraryId: p.string().length(10),
    cdnHost: p.string().length(100),
    apiKey: p.text(),
    readOnlyKey: p.text(),
    tokenKey: p.text(),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * A video of the platform, at the provider it was uploaded to: Bunny's video id, or the stored file of a video
 * played from storage.
 */
export const Video = defineEntity({
  name: 'Video',
  tableName: 'video',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    provider: p.string().length(16),
    externalId: p.string().length(64).nullable().index(),
    fileId: p.uuid().nullable(),
    name: p.string().length(200),
    size: p.bigint('number'),
    status: p.string().length(16),
    durationSeconds: p.integer().nullable(),
    /** Highest first, comma-separated, e.g. `1080p,720p`. */
    resolutions: p.string().length(100).nullable(),
    /** The provider's reason for a failed video. */
    failure: p.string().length(64).nullable(),
    createdAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date()),
    updatedAt: p
      .datetime()
      .defaultRaw('current_timestamp')
      .onCreate(() => new Date())
      .onUpdate(() => new Date()),
  },
});

/**
 * Seconds of the platform's videos played from storage in a calendar month (UTC `YYYY-MM`), added up from the student
 * player's heartbeats: storage has no statistics of its own (ADR 0025). Bunny's videos are counted by Bunny.
 */
export const VideoWatch = defineEntity({
  name: 'VideoWatch',
  tableName: 'video_watch',
  ...tenantScoped,
  uniques: [{ properties: ['tenantId', 'month'] }],
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    month: p.string().length(7),
    seconds: p.bigint('number'),
  },
});
