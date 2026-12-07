import { describe, expect, it } from 'vitest';
import { coursesModule } from '../src/module';

// Messages of the courses module (ADR 0011: namespace `courses`), PL and EN from day one (CLAUDE.md invariant 7).

describe('courses messages', () => {
  it('ships PL and EN copy for the refusals of lesson content and publishing (PLAN 2.3c)', () => {
    const { pl, en } = coursesModule.messages ?? { pl: {}, en: {} };
    const errors = (messages: Record<string, unknown>) =>
      (messages.errors ?? {}) as Record<string, string>;

    expect(Object.keys(errors(pl)).sort()).toEqual([
      'conflict',
      'emptyTextLessons',
      'invalidDocument',
      'invalidImage',
    ]);
    expect(Object.keys(errors(en)).sort()).toEqual(Object.keys(errors(pl)).sort());
    for (const messages of [pl, en]) {
      // The screen passes the titles of the lessons to fill, as a list in the reader's language.
      expect(errors(messages).emptyTextLessons).toContain('{lessons}');
    }
  });
});
