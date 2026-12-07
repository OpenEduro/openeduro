import { defineModule } from '@openeduro/platform';
import { LessonComment } from './entity';
import { Migration20261204142338CommentsInit } from './migrations/Migration20261204142338CommentsInit';

/**
 * Comments under lessons (PLAN 2.3b; developer's decision: a module of its own). No replies, notifications or
 * moderation queue: an author deletes their own comments, the platform's owners and admins anyone's.
 */
export const commentsModule = defineModule({
  id: 'comments',
  version: '1.0.0',
  dependsOn: ['courses'],
  entities: [LessonComment],
  migrations: [
    { name: 'Migration20261204142338CommentsInit', class: Migration20261204142338CommentsInit },
  ],
});
