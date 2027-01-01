import { defineModule, on, type EventBus, type ModuleDefinition } from '@openeduro/platform';
import { endAttempt } from './attempts';
import { Quiz, QuizAllowance, QuizAttempt } from './entity';
import { attemptGraded, attemptTimeUp, attemptWaiting } from './events';
import { Migration20261231135510QuizzesInit } from './migrations/Migration20261231135510QuizzesInit';
import { Migration20270101115000QuizNotify } from './migrations/Migration20270101115000QuizNotify';

/** Quizzes of courses (PLAN Phase 5, ADR 0055). `events` is built on first use by the worker. */
export function quizzesModule({ events }: { events: () => Promise<EventBus> }): ModuleDefinition {
  return defineModule({
    id: 'quizzes',
    version: '1.0.0',
    dependsOn: ['courses', 'enrolments'],
    entities: [Quiz, QuizAttempt, QuizAllowance],
    migrations: [
      { name: 'Migration20261231135510QuizzesInit', class: Migration20261231135510QuizzesInit },
      { name: 'Migration20270101115000QuizNotify', class: Migration20270101115000QuizNotify },
    ],
    emits: [attemptTimeUp, attemptWaiting, attemptGraded],
    listens: [
      on(attemptTimeUp, 'job', async ({ attemptId }, context) =>
        endAttempt(context, await events(), attemptId),
      ),
    ],
  });
}
