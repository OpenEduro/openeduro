import { describe, expect, it } from 'vitest';
import { renderMigration, tablesOf } from '../src/migration-source';

// The statements MikroORM emits for a tenant-scoped entity (seen in `schemaDrift()`'s output).
const NEW_TABLE: [string, string, string, string, string, string] = [
  'create table "course" ("id" uuid not null, "tenant_id" uuid not null, "slug" varchar(80) not null, primary key ("id"))',
  'create index "course_tenant_id_index" on "course" ("tenant_id")',
  'alter table "course" add constraint "course_tenant_id_slug_unique" unique ("tenant_id", "slug")',
  'alter table "course" enable row level security',
  'alter table "course" force row level security',
  `create policy "course_tenant_policy" on "course" using ("tenant_id" = current_setting('app.tenant_id')::uuid)`,
];

describe('tablesOf (ADR 0023)', () => {
  it.each(NEW_TABLE)('finds the table of %s', (statement) => {
    expect(tablesOf(statement)).toEqual(['course']);
  });

  it('finds the table a foreign key points to as well', () => {
    expect(
      tablesOf(
        'alter table "course_module" add constraint "course_module_course_id_foreign" foreign key ("course_id") references "course" ("id") on update cascade on delete cascade',
      ),
    ).toEqual(['course_module', 'course']);
  });

  it('reports a statement it cannot read, so the generator refuses instead of guessing', () => {
    expect(tablesOf('alter index "course_tenant_id_idx" rename to "course_tenant_id_index"')).toBe(
      undefined,
    );
  });
});

describe('renderMigration (ADR 0023)', () => {
  it('writes a migration class that adds each statement, quoting it safely', () => {
    const source = renderMigration({
      className: 'Migration20261204120000CourseInit',
      statements: [NEW_TABLE[0], NEW_TABLE[5], 'select `${x}` as "back\\slash"'],
    });

    expect(source).toContain("import { Migration } from '@mikro-orm/migrations';");
    expect(source).toContain('export class Migration20261204120000CourseInit extends Migration {');
    expect(source).toContain(`this.addSql(${JSON.stringify(NEW_TABLE[0])});`);
    expect(source).toContain(`this.addSql(${JSON.stringify(NEW_TABLE[5])});`);
    expect(source).toContain(`this.addSql(${JSON.stringify('select `${x}` as "back\\slash"')});`);
  });

  it('refuses a class name that is not a migration name', () => {
    expect(() => renderMigration({ className: 'Course; drop', statements: [] })).toThrow(TypeError);
  });
});
