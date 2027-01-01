import { QuizError, SAVE_QUIZ_SCHEMA } from '@openeduro/quizzes';
import { describe, expect, it } from 'vitest';
import {
  answerLetter,
  choiceList,
  countdown,
  gradesPayload,
  gradingHref,
  gradingState,
  hasQuizErrors,
  newQuestion,
  quizDraft,
  quizErrors,
  quizPayload,
  quizRefusal,
  toldMinutes,
  ungraded,
  withCorrect,
  withNewAnswer,
  withType,
  withoutAnswer,
  type QuestionDraft,
  type QuizDraft,
} from './quiz-forms';

const newId = () => crypto.randomUUID();

/** A finished question with the answers "Tak" (correct) and "Nie", and two empty rows. */
function finished(): QuestionDraft {
  const question = newQuestion(newId);
  return {
    ...question,
    text: ' Czy to działa? ',
    answers: question.answers.map((answer, index) => ({
      ...answer,
      text: ['Tak', ' Nie '][index] ?? '',
      correct: index === 0,
    })),
  };
}
const draft = (questions: QuestionDraft[], settings = {}): QuizDraft => ({
  questions,
  settings: { ...quizDraft(null, newId).settings, ...settings },
});

describe('the quiz editor (mockup QuizEditor)', () => {
  it('starts with the usual settings and saves what the module accepts', () => {
    const value = draft([
      finished(),
      { ...finished(), type: 'boolean', correct: 'false' },
      { ...finished(), type: 'open' },
    ]);
    expect(value.settings).toMatchObject({ pass: '70', draw: '' });
    expect(hasQuizErrors(quizErrors(value))).toBe(false);
    const saved = SAVE_QUIZ_SCHEMA.parse({ revision: 0, ...quizPayload(value) });
    expect(saved.questions[0]).toMatchObject({
      text: 'Czy to działa?',
      answers: [
        { text: 'Tak', correct: true },
        { text: 'Nie', correct: false },
      ],
    });
    expect(saved.questions[1]).toMatchObject({ type: 'boolean', correct: false });
    expect(saved.questions[2]).not.toHaveProperty('answers');
    const again = quizDraft({ courseId: '', lessonId: '', ...saved, revision: 1 }, newId);
    expect(quizPayload(again)).toEqual(quizPayload(value));
  });

  it('checks the settings as the mockup does', () => {
    const errors = (settings: object) => quizErrors(draft([finished()], settings)).settings;
    expect(errors({ pass: '101', minutes: '181', attempts: '11', draw: '2' })).toEqual({
      pass: { key: 'valueMax', values: { max: 100 } },
      minutes: { key: 'valueMax', values: { max: 180 } },
      attempts: { key: 'valueMax', values: { max: 10 } },
      draw: { own: 'poolSize', values: { max: 1 } },
    });
    expect(errors({ pass: '', minutes: '1,5', draw: '0' })).toEqual({
      pass: { key: 'required' },
      minutes: { key: 'integer' },
      draw: { key: 'valueMin', values: { min: 1 } },
    });
  });

  it('wants two answers, a marked one, and no empty one marked', () => {
    const errorsOf = (question: QuestionDraft) =>
      quizErrors(draft([question])).questions[question.id];
    const empty = newQuestion(newId);
    const [a, b, c] = empty.answers.map(({ id }) => id);
    expect(errorsOf(empty)).toEqual({
      text: { key: 'required' },
      byAnswer: { [a ?? '']: { own: 'twoAnswers' }, [b ?? '']: { own: 'twoAnswers' } },
      answers: { own: 'markCorrect' },
    });
    expect(errorsOf(withCorrect({ ...finished(), id: 'q' }, 'x', true))?.answers).toEqual({
      own: 'markCorrect',
    });
    const blank = { ...finished(), answers: finished().answers };
    const third = blank.answers[2]?.id ?? '';
    expect(errorsOf(withCorrect(blank, third, true))).toEqual({
      byAnswer: { [third]: { own: 'correctEmpty' } },
    });
    expect(c).toBeDefined();
    expect(errorsOf({ ...finished(), type: 'boolean' })).toEqual({
      answers: { own: 'markCorrect' },
    });
    expect(errorsOf({ ...finished(), explanation: 'x'.repeat(301) })).toHaveProperty('explanation');
  });

  it('keeps one correct answer of a single choice, and 2 to 6 answers', () => {
    const question = finished();
    const second = question.answers[1]?.id ?? '';
    const marked = (each: QuestionDraft) => each.answers.map(({ correct }) => correct);
    expect(marked(withCorrect(question, second, true))).toEqual([false, true, false, false]);
    const both = withCorrect(withType(question, 'multi'), second, true);
    expect(marked(both)).toEqual([true, true, false, false]);
    expect(marked(withType(both, 'single'))).toEqual([true, false, false, false]);
    let grown = question;
    for (let index = 0; index < 5; index++) grown = withNewAnswer(grown, newId);
    expect(grown.answers).toHaveLength(6);
    for (const { id } of grown.answers) grown = withoutAnswer(grown, id);
    expect(grown.answers).toHaveLength(2);
    expect([0, 5].map(answerLetter)).toEqual(['A', 'F']);
  });
});

describe('grading (mockup Grading)', () => {
  it('needs a mark for each answer', () => {
    const drafts = {
      a: { mark: 'half' as const, comment: ' Dobrze ' },
      b: { mark: '' as const, comment: '' },
    };
    expect(ungraded(drafts)).toEqual(['b']);
    expect(gradesPayload(drafts)).toEqual({ a: { mark: 'half', comment: 'Dobrze' } });
  });

  it('keeps the list in the address', () => {
    const attemptId = newId();
    const state = { kind: 'quizzes' as const, all: true, page: 3, attemptId };
    const url = new URL(gradingHref('c', state), 'http://x');
    expect(url.pathname).toBe('/admin/courses/c/grading');
    expect(gradingState(Object.fromEntries(url.searchParams))).toEqual(state);
    expect(gradingState({ page: '-1', attempt: 'x', show: ['all'] })).toEqual({
      kind: null,
      all: false,
      page: 1,
      attemptId: null,
    });
  });
});

describe("the student's screen (mockup StudentQuiz)", () => {
  it('counts down', () => {
    expect([1_450_000, 59_001, 0, -5, 3_900_000].map(countdown)).toEqual([
      '24:10',
      '01:00',
      '00:00',
      '00:00',
      '1:05:00',
    ]);
    expect([400_000, 300_000, 90_000, 60_000, 0].map(toldMinutes)).toEqual([null, 5, 5, 1, 1]);
  });

  it('names true and false', () => {
    const names = { yes: 'Prawda', no: 'Fałsz' };
    expect(choiceList({ type: 'boolean', answers: [] }, names)).toEqual([
      { id: 'true', text: 'Prawda' },
      { id: 'false', text: 'Fałsz' },
    ]);
  });

  it('tells the refusals of the module from other errors', () => {
    expect(quizRefusal(new QuizError('incomplete', ['a']))).toEqual({
      refusal: 'incomplete',
      items: ['a'],
    });
    expect(quizRefusal(new Error('x'))).toEqual({ refusal: 'unexpected', items: [] });
  });
});
