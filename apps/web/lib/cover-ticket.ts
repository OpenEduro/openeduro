// Server only. A cover's upload is completed and aborted with a ticket, not with its bare file id (ADR 0035): the
// ticket seals the file id for the platform that started the upload as a cover, so a pending image another flow
// started (a page builder image) cannot be taken as a cover, nor another platform's upload aborted.
import type { SecretBox } from '@openeduro/platform';
import { z } from 'zod';

const ID = z.uuid();

const context = (tenantId: string) => `cover-upload:${tenantId}`;

/** What `startCoverAction` hands the browser in place of the file id. */
export function coverTicket(box: SecretBox, tenantId: string, fileId: string): string {
  return box.seal(fileId, context(tenantId));
}

/** The file of a cover's upload this platform started, or null for anything else. */
export function coverUpload(box: SecretBox, tenantId: string, ticket: unknown): string | null {
  if (typeof ticket !== 'string' || ticket.length > 500) return null;
  try {
    const fileId = box.open(ticket, context(tenantId));
    return ID.safeParse(fileId).success ? fileId : null;
  } catch {
    return null;
  }
}
