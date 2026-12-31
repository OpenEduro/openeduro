import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import { endAttempt } from './attempts';
import { Quiz, QuizAllowance, QuizAttempt } from './entity';
import { attemptGraded, attemptTimeUp } from './events';
import { Migration20261231135510QuizzesInit } from './migrations/Migration20261231135510QuizzesInit';

/** Quizzes of courses (PLAN Phase 5, ADR 0055). `events` is built on first use by the worker. */
export function quizzesModule({ events }: { events: () => Promise<EventBus> }): ModuleDefinition {
  return defineModule({
    id: 'quizzes',
    version: '1.0.0',
    dependsOn: ['courses', 'enrolments'],
    entities: [Quiz, QuizAttempt, QuizAllowance],
    migrations: [
      { name: 'Migration20261231135510QuizzesInit', class: Migration20261231135510QuizzesInit },
    ],
    emits: [attemptTimeUp, attemptGraded],
    listens: [
      on(attemptTimeUp, 'job', async ({ attemptId }, context) =>
        endAttempt(context, await events(), attemptId),
      ),
    ],
  });
}
