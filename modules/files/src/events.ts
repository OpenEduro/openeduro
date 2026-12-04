import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

/** A file was discarded; the files module deletes it from storage in the background. */
export const fileDiscarded = defineEvent('files.file-discarded', z.object({ fileId: z.uuid() }));
