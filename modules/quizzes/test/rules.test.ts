import { describe, expect, it } from 'vitest';
import {
  asked,
  isRight,
  outcomeOf,
  questionsFor,
  resultOf,
  scoreOf,
  shownCount,
  toGrade,
  unanswered,
  type Question,
} from '../src/rules';

const base = { text: 'Pytanie?', explanation: 'Bo tak.' };
const answers = (...correct: boolean[]) =>
  correct.map((each, index) => ({ id: `a${index}`, text: `Odpowiedź ${index}`, correct: each }));
const single: Question = { ...base, id: 's', type: 'single', answers: answers(false, true) };
const multi: Question = { ...base, id: 'm', type: 'multi', answers: answers(true, true, false) };
const truth: Question = { ...base, id: 't', type: 'boolean', correct: false };
const open: Question = { ...base, id: 'o', type: 'open' };
const all = [single, multi, truth, open];
const right = { s: ['a1'], m: ['a1', 'a0'], t: ['false'] };

describe('answers', () => {
  it('are right only when exactly the right ones are chosen', () => {
    expect(isRight(single, ['a1'])).toBe(true);
    expect(isRight(single, ['a0', 'a1'])).toBe(false);
    expect(isRight(multi, ['a0'])).toBe(false);
    expect(isRight(multi, ['a0', 'a1', 'a2'])).toBe(false);
    expect(isRight(multi, ['a1', 'a0', 'a0'])).toBe(true);
    expect(isRight(truth, ['false'])).toBe(true);
    expect(isRight(truth, undefined)).toBe(false);
    expect(isRight(open, 'Moja odpowiedź')).toBeNull();
  });

  it('may be sent once everything is answered, an open question with a sentence', () => {
    expect(unanswered(all, { ...right, o: 'Za krótko.' })).toEqual(['o']);
    expect(unanswered(all, { o: 'Opisuję tu swój sukces.' })).toEqual(['s', 'm', 't']);
    expect(unanswered(all, { ...right, o: 'Opisuję tu swój sukces.' })).toEqual([]);
  });
});

describe('the score', () => {
  it('gives a point for each question, and by the grade for an open one', () => {
    const given = { ...right, o: 'Opisuję tu swój sukces.' };
    expect(scoreOf(all, given)).toEqual({ points: 3, pending: 1, total: 4, percent: 75 });
    const graded = scoreOf(all, given, { o: { mark: 'half', comment: '' } });
    expect(graded).toEqual({ points: 3.5, pending: 0, total: 4, percent: 87 });
  });

  it('gives nothing for an empty open answer, which nobody has to grade', () => {
    expect(toGrade(all, { ...right, o: '   ' })).toEqual([]);
    expect(scoreOf(all, right)).toMatchObject({ points: 3, pending: 0 });
  });

  it('is told as soon as no grade can change it', () => {
    const score = { points: 3, pending: 1, total: 4, percent: 75 };
    expect(outcomeOf(score, 70)).toBe('passed');
    expect(outcomeOf(score, 80)).toBe('waiting');
    expect(outcomeOf({ ...score, points: 2 }, 80)).toBe('failed');
    expect(outcomeOf({ ...score, points: 0, pending: 0 }, 0)).toBe('passed');
    // 2 of 3 is 66.67%: rounding must not pass 67%.
    expect(outcomeOf({ points: 2, pending: 0, total: 3, percent: 66 }, 67)).toBe('failed');
    expect(outcomeOf({ points: 2, pending: 0, total: 3, percent: 66 }, 66)).toBe('passed');
  });
});

describe('the questions of an attempt', () => {
  it('keep their order without mixing, also when only some are drawn', () => {
    expect(questionsFor(all, { draw: null, shuffle: false }, () => 0)).toEqual(all);
    const some = questionsFor(all, { draw: 2, shuffle: false }, () => 0);
    expect(some).toHaveLength(2);
    expect(some).toEqual(all.filter((question) => some.includes(question)));
  });

  it('are mixed with their answers, losing none', () => {
    const mixed = questionsFor(all, { draw: null, shuffle: true }, () => 0);
    expect(mixed.map(({ id }) => id)).not.toEqual(all.map(({ id }) => id));
    expect(mixed.map(({ id }) => id).sort()).toEqual(['m', 'o', 's', 't']);
    const mixedMulti = mixed.find(({ id }) => id === 'm');
    expect(mixedMulti && scoreOf([mixedMulti], right).points).toBe(1);
    expect(shownCount(4, null)).toBe(4);
    expect(shownCount(4, 10)).toBe(4);
  });

  it('never tell which answers are right before they may', () => {
    expect(JSON.stringify(all.map(asked))).not.toMatch(/correct|Bo tak/);
    const hidden = resultOf(single, right, {}, { revealed: false });
    expect(hidden).toMatchObject({ right: true, correct: null, explanation: '' });
    const shown = resultOf(single, right, {}, { revealed: true });
    expect(shown).toMatchObject({ correct: ['a1'], explanation: 'Bo tak.' });
  });
});
