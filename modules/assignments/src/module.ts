import type { FileStorage } from '@openeduro/files';
import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import { Assignment, AssignmentAllowance, Submission, WorkAlert } from './entity';
import { submissionGraded, submissionSent, uploadStale, workAlertsDue } from './events';
import { dropStaleUpload } from './submissions';
import { Migration20270101115008AssignmentsInit } from './migrations/Migration20270101115008AssignmentsInit';

/** Assignments of courses (PLAN Phase 5, ADR 0056). `storage` is created on first use by the worker. */
export function assignmentsModule({ storage }: { storage: () => FileStorage }): ModuleDefinition {
  return defineModule({
    id: 'assignments',
    version: '1.0.0',
    dependsOn: ['courses', 'enrolments', 'files'],
    entities: [Assignment, Submission, AssignmentAllowance, WorkAlert],
    migrations: [
      {
        name: 'Migration20270101115008AssignmentsInit',
        class: Migration20270101115008AssignmentsInit,
      },
    ],
    emits: [submissionSent, submissionGraded, uploadStale, workAlertsDue],
    listens: [
      on(uploadStale, 'job', (payload, context) => dropStaleUpload(context, storage(), payload)),
    ],
  });
}
