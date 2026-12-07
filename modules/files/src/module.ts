import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import { StoredFile } from './entity';
import { fileDiscarded } from './events';
import { purgeDiscardedFile } from './files';
import { Migration20261204091054FilesInit } from './migrations/Migration20261204091054FilesInit';
import type { FileStorage } from './storage';

/**
 * Files in S3-compatible storage (PLAN 2.2, ADR 0025): attachments, lesson audio, the logo, videos played from
 * storage, page images (PLAN 4) and downloadable products' files (PLAN 3). `storage` is created on first use, so
 * processes that only read the module list need no storage settings.
 */
export function filesModule({ storage }: { storage: () => FileStorage }): ModuleDefinition {
  return defineModule({
    id: 'files',
    version: '1.0.0',
    entities: [StoredFile],
    migrations: [
      { name: 'Migration20261204091054FilesInit', class: Migration20261204091054FilesInit },
    ],
    emits: [fileDiscarded],
    listens: [
      on(fileDiscarded, 'job', ({ fileId }, context) =>
        purgeDiscardedFile(context, storage(), fileId),
      ),
    ],
  });
}
