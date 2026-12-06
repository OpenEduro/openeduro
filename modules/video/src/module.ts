import { defineModule, on, type ModuleDefinition } from '@openeduro/platform';
import { Video, VideoAccount, VideoSettings, VideoWatch } from './entity';
import { videoDiscarded } from './events';
import { Migration20261204091850VideoInit } from './migrations/Migration20261204091850VideoInit';
import { Migration20261204142145VideoWatch } from './migrations/Migration20261204142145VideoWatch';
import type { VideoDeps } from './providers';
import { purgeDiscardedVideo } from './video';

/**
 * Lesson videos (PLAN 2.2, ADR 0007, 0025): played from the installation's storage, or from the platform's own Bunny
 * Stream library. `deps` are created on first use, so processes that only read the module list need none of them.
 */
export function videoModule({ deps }: { deps: () => VideoDeps }): ModuleDefinition {
  return defineModule({
    id: 'video',
    version: '1.0.0',
    dependsOn: ['files'],
    entities: [VideoSettings, VideoAccount, Video, VideoWatch],
    migrations: [
      { name: 'Migration20261204091850VideoInit', class: Migration20261204091850VideoInit },
      { name: 'Migration20261204142145VideoWatch', class: Migration20261204142145VideoWatch },
    ],
    emits: [videoDiscarded],
    listens: [
      on(videoDiscarded, 'job', ({ videoId }, context) =>
        purgeDiscardedVideo(context, deps(), videoId),
      ),
    ],
  });
}
