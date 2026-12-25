import { defineModule } from '@openeduro/platform';
import { StudentImport, StudentImportRow, StudentProfile } from './entity';
import { studentImportQueued } from './events';
import { Migration20261225153145StudentsInit } from './migrations/Migration20261225153145StudentsInit';

/**
 * What the creator records about students (PLAN 3, ADR 0038): tags, a private note and the CSV import. Students are
 * Better Auth users, referenced by id only; the app composes the screens and does the import's work. Parents first:
 * a platform's deletion removes children first.
 */
export const studentsModule = defineModule({
  id: 'students',
  version: '1.0.0',
  entities: [StudentProfile, StudentImport, StudentImportRow],
  migrations: [
    { name: 'Migration20261225153145StudentsInit', class: Migration20261225153145StudentsInit },
  ],
  emits: [studentImportQueued],
});
