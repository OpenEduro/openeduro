import { randomUUID } from 'node:crypto';
import { defineEntity, p } from '@mikro-orm/core';
import { Migration } from '@mikro-orm/migrations';
import { tenantProperties, tenantScoped } from '@openeduro/db';
import { z } from 'zod';
import { defineEvent, defineModule, on, type TenantContext } from '../src/index';

// Two test-only modules: `notes` emits an event, `activity` reacts to it, once in the same transaction and once
// in a background job. They mirror how real modules use the platform (ADR 0010).

const tenantTableSql = (table: string, columns: string) => [
  `create table "${table}" (id uuid primary key, tenant_id uuid not null, ${columns});`,
  `create index on "${table}" (tenant_id);`,
  `alter table "${table}" enable row level security;`,
  `alter table "${table}" force row level security;`,
  `create policy tenant on "${table}" using (tenant_id = current_setting('app.tenant_id')::uuid) with check (tenant_id = current_setting('app.tenant_id')::uuid);`,
];

export const noteCreated = defineEvent(
  'notes.note-created',
  z.object({ noteId: z.uuid(), title: z.string().min(1) }),
);

export const Note = defineEntity({
  name: 'Note',
  tableName: 'notes_note',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    title: p.string(),
  },
});

class NotesInit extends Migration {
  override up(): void {
    for (const sql of tenantTableSql('notes_note', 'title text not null')) this.addSql(sql);
  }
}

/** Part of the notes module's public contract: how many notes the tenant has (another module counts through it). */
export const countNotes = ({ em }: TenantContext): Promise<number> => em.count(Note, {});

/** The notes module's search: notes whose title contains the query, the tenant's own only (RLS). */
const searchNotes = async ({ em }: TenantContext, query: string, { limit }: { limit: number }) =>
  (
    await em.find(
      Note,
      { title: { $ilike: `%${query.replace(/[\\%_]/g, '\\$&')}%` } },
      { limit, orderBy: { title: 'asc' } },
    )
  ).map((note) => ({ kind: 'note', id: note.id, title: note.title }));

export const notesModule = defineModule({
  id: 'notes',
  version: '1.0.0',
  entities: [Note],
  search: searchNotes,
  migrations: [{ name: 'Migration20261202100000NotesInit', class: NotesInit }],
  emits: [noteCreated],
  messages: { pl: { title: 'Notatki' }, en: { title: 'Notes' } },
});

export const ActivityEntry = defineEntity({
  name: 'ActivityEntry',
  tableName: 'activity_entry',
  ...tenantScoped,
  properties: {
    id: p
      .uuid()
      .primary()
      .onCreate(() => randomUUID()),
    ...tenantProperties,
    message: p.string(),
  },
});

class ActivityInit extends Migration {
  override up(): void {
    for (const sql of tenantTableSql('activity_entry', 'message text not null')) this.addSql(sql);
  }
}

/** Titles whose job handler fails on purpose, with how many attempts are left to fail; and attempts per title. */
export const plannedFailures = new Map<string, number>();
export const jobAttempts = new Map<string, number>();

export const activityModule = defineModule({
  id: 'activity',
  version: '1.0.0',
  dependsOn: ['notes'],
  entities: [ActivityEntry],
  migrations: [{ name: 'Migration20261202100100ActivityInit', class: ActivityInit }],
  listens: [
    on(noteCreated, 'sync', async ({ title }, { em, tenantId }) => {
      em.create(ActivityEntry, { tenantId, message: `sync: ${title}` });
      await em.flush();
    }),
    on(
      noteCreated,
      'job',
      async ({ title }, { em, tenantId }) => {
        jobAttempts.set(title, (jobAttempts.get(title) ?? 0) + 1);
        const failuresLeft = plannedFailures.get(title) ?? 0;
        if (failuresLeft > 0) {
          plannedFailures.set(title, failuresLeft - 1);
          throw new Error('planned failure');
        }
        em.create(ActivityEntry, { tenantId, message: `job: ${title}` });
        await em.flush();
      },
      { retryLimit: 2, retryDelaySeconds: 1 },
    ),
  ],
  messages: { pl: { title: 'Aktywność' }, en: { title: 'Activity' } },
});

class LeakyInit extends Migration {
  override up(): void {
    this.addSql('create table "leaky_table" (id uuid primary key, tenant_id uuid not null);');
  }
}

/** A module whose table forgot RLS: the coverage check must catch it. */
export const leakyModule = defineModule({
  id: 'leaky',
  version: '1.0.0',
  migrations: [{ name: 'Migration20261202100200LeakyInit', class: LeakyInit }],
});

class LeakyViewInit extends Migration {
  override up(): void {
    // A view runs as its owner, so it bypasses the RLS of the table below it.
    this.addSql('create view "notes_everything" as select * from "notes_note";');
  }
}

/** A module that exposes another table through a view: the coverage check must catch it. */
export const leakyViewModule = defineModule({
  id: 'leaky-view',
  version: '1.0.0',
  dependsOn: ['notes'],
  migrations: [{ name: 'Migration20261202100300LeakyViewInit', class: LeakyViewInit }],
});

class PermissiveInit extends Migration {
  override up(): void {
    this.addSql('create table "permissive_table" (id uuid primary key, tenant_id uuid not null);');
    this.addSql('alter table "permissive_table" enable row level security;');
    this.addSql('alter table "permissive_table" force row level security;');
    this.addSql('create policy everyone on "permissive_table" using (true) with check (true);');
  }
}

/** A module whose RLS policy lets every tenant through: the coverage check must catch it. */
export const permissiveModule = defineModule({
  id: 'permissive',
  version: '1.0.0',
  migrations: [{ name: 'Migration20261202100400PermissiveInit', class: PermissiveInit }],
});

class DoublePolicyInit extends Migration {
  override up(): void {
    for (const sql of tenantTableSql('double_policy', 'label text not null')) this.addSql(sql);
    // Permissive policies are OR-ed: this second one lets every tenant through despite the first.
    this.addSql('create policy everyone on "double_policy" using (true);');
  }
}

/** A tenant policy plus a permissive catch-all: the coverage check must catch it. */
export const doublePolicyModule = defineModule({
  id: 'double-policy',
  version: '1.0.0',
  migrations: [{ name: 'Migration20261202100500DoublePolicyInit', class: DoublePolicyInit }],
});
