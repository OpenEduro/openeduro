import type { StudentAssignment, SubmissionDetail, WorkFile } from '@openeduro/assignments';
import { mediaKindOf } from '@openeduro/assignments/rules';
import { fileUrl } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import type { StudentAssignmentView, SubmissionView, WorkFileView } from './assignment-forms';
import { getStorage } from './media';

// The files of students' work with their signed links (ADR 0056, invariant 11). The caller has checked who asks: the
// student whose work it is, or the platform's team.

/** Long enough to watch a recording twice; a file to download gets the default quarter hour. */
const PLAYED_SECONDS = 60 * 60;

async function fileView(
  context: TenantContext,
  file: WorkFile | null,
): Promise<WorkFileView | null> {
  if (!file) return null;
  const media = mediaKindOf(file.name, file.kind);
  const url = await fileUrl(context, getStorage(), file.id, {
    expiresInSeconds: media ? PLAYED_SECONDS : undefined,
  });
  return { ...file, url, media };
}

/** One after another: they share the transaction's connection. */
async function withFiles<T extends { file: WorkFile | null }>(
  context: TenantContext,
  rows: readonly T[],
): Promise<(Omit<T, 'file'> & { file: WorkFileView | null })[]> {
  const views = [];
  for (const row of rows) views.push({ ...row, file: await fileView(context, row.file) });
  return views;
}

export const studentAssignmentView = async (
  context: TenantContext,
  assignment: StudentAssignment,
): Promise<StudentAssignmentView> => ({
  ...assignment,
  file: await fileView(context, assignment.file),
  sent: await withFiles(context, assignment.sent),
});

export const submissionView = async (
  context: TenantContext,
  submission: SubmissionDetail,
): Promise<SubmissionView> => ({
  ...submission,
  file: await fileView(context, submission.file),
  earlier: await withFiles(context, submission.earlier),
});
