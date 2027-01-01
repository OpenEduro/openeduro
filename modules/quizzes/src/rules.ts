// Browser-safe: the quiz editor, its preview and the student's quiz import this file (ADR 0055).

/** One answer, several, true or false, or the student's own words, which a person grades. */
export const QUESTION_TYPES = ['single', 'multi', 'boolean', 'open'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTIONS_MAX = 100;
export const QUESTION_MIN_LENGTH = 5;
export const QUESTION_MAX_LENGTH = 500;
export const ANSWERS_MIN = 2;
export const ANSWERS_MAX = 6;
export const ANSWER_MAX_LENGTH = 300;
export const EXPLANATION_MAX_LENGTH = 300;
/** What a student writes under an open question. */
export const OPEN_ANSWER_MIN_LENGTH = 20;
export const OPEN_ANSWER_MAX_LENGTH = 800;

export const PASS_MAX = 100;
export const MINUTES_MAX = 180;
export const ATTEMPTS_MAX = 10;
/** The most attempts one person may start in an hour, whatever the quiz allows. */
export const STARTS_PER_HOUR = 20;

/** Answers on their way when the time ends still count. */
export const GRACE_SECONDS = 10;

/** The grades of an open answer: a whole point, half of one, or none. */
export const MARKS = ['full', 'half', 'none'] as const;
export type Mark = (typeof MARKS)[number];
export const COMMENT_MAX_LENGTH = 2000;

export interface QuizSettings {
  /** The percent of points that passes. */
  pass: number;
  /** 0 is no limit. */
  minutes: number;
  /** 0 is no limit. */
  attempts: number;
  /** How many questions an attempt draws; null takes them all. */
  draw: number | null;
  /** Questions, and the answers to choose from, in another order each time. */
  shuffle: boolean;
  /** Whether the team gets an email about answers that wait for a grade (ADR 0056). */
  notify: boolean;
}

export const DEFAULT_SETTINGS: QuizSettings = {
  pass: 70,
  minutes: 0,
  attempts: 3,
  draw: null,
  shuffle: true,
  notify: true,
};

export interface ChoiceAnswer {
  id: string;
  text: string;
  correct: boolean;
}

interface QuestionBase {
  id: string;
  text: string;
  /** Shown once the correct answers are; may be empty. */
  explanation: string;
}

export type Question =
  | (QuestionBase & { type: 'single' | 'multi'; answers: ChoiceAnswer[] })
  | (QuestionBase & { type: 'boolean'; correct: boolean })
  | (QuestionBase & { type: 'open' });

/** What a student gave: the ids of the answers they chose (`true` or `false` for such a question), or their text. */
export type Given = string[] | string;
export type Answers = Record<string, Given>;

export interface Grade {
  mark: Mark;
  comment: string;
}
/** The grades of the open answers, by question. */
export type Grades = Record<string, Grade>;

const BOOLEAN_ANSWERS = ['true', 'false'] as const;

/** The ids a student may choose from; none for an open question. */
export function choicesOf(question: Question): readonly string[] {
  if (question.type === 'open') return [];
  return question.type === 'boolean' ? BOOLEAN_ANSWERS : question.answers.map(({ id }) => id);
}

/** The ids that are right; none for an open question. */
export function correctOf(question: Question): readonly string[] {
  if (question.type === 'open') return [];
  if (question.type === 'boolean') return [String(question.correct)];
  return question.answers.filter(({ correct }) => correct).map(({ id }) => id);
}

const chosen = (given: Given | undefined): string[] =>
  Array.isArray(given) ? [...new Set(given)] : [];

/** Whether something was answered; for an open question, with anything but spaces. */
export function isAnswered(question: Pick<Question, 'type'>, given: Given | undefined): boolean {
  return question.type === 'open'
    ? typeof given === 'string' && given.trim() !== ''
    : chosen(given).length > 0;
}

/** Whether exactly the right answers were chosen; null for an open question. */
export function isRight(question: Question, given: Given | undefined): boolean | null {
  if (question.type === 'open') return null;
  const mine = chosen(given);
  const correct = correctOf(question);
  return mine.length === correct.length && mine.every((id) => correct.includes(id));
}

/** Open answers somebody still has to grade. An empty one is worth nothing, and needs nobody. */
export function toGrade(
  questions: readonly Question[],
  answers: Answers,
  grades: Grades = {},
): Question[] {
  return questions.filter(
    (question) =>
      question.type === 'open' &&
      isAnswered(question, answers[question.id]) &&
      !grades[question.id],
  );
}

const MARK_POINTS: Readonly<Record<Mark, number>> = { full: 1, half: 0.5, none: 0 };

export interface Score {
  points: number;
  /** Points that open answers without a grade may still bring. */
  pending: number;
  total: number;
  /** Of the points so far, rounded down. */
  percent: number;
}

export function scoreOf(
  questions: readonly Question[],
  answers: Answers,
  grades: Grades = {},
): Score {
  const points = questions.reduce((sum, question) => {
    const given = answers[question.id];
    if (question.type !== 'open') return sum + (isRight(question, given) ? 1 : 0);
    const grade = grades[question.id];
    return sum + (grade ? MARK_POINTS[grade.mark] : 0);
  }, 0);
  const total = questions.length;
  return {
    points,
    pending: toGrade(questions, answers, grades).length,
    total,
    percent: total === 0 ? 0 : Math.floor((points * 100) / total),
  };
}

export type Outcome = 'passed' | 'failed' | 'waiting';

/** The result, as soon as no grade can change it (D6). */
export function outcomeOf({ points, pending, total }: Score, pass: number): Outcome {
  const enough = pass * total;
  if (points * 100 >= enough) return 'passed';
  return (points + pending) * 100 >= enough ? 'waiting' : 'failed';
}

/** A whole number from 0 up to, not including, `limit`. */
export type Random = (limit: number) => number;

function shuffled<T>(items: readonly T[], random: Random): T[] {
  const mixed = [...items];
  for (let last = mixed.length - 1; last > 0; last -= 1) {
    const other = random(last + 1);
    [mixed[last], mixed[other]] = [mixed[other] as T, mixed[last] as T];
  }
  return mixed;
}

/** The questions of one attempt: drawn from all of them, and mixed when the quiz says so. */
export function questionsFor(
  questions: readonly Question[],
  { draw, shuffle }: Pick<QuizSettings, 'draw' | 'shuffle'>,
  random: Random,
): Question[] {
  const mixed = shuffled(questions, random);
  const taken = draw === null ? mixed : mixed.slice(0, draw);
  if (!shuffle) return questions.filter((question) => taken.includes(question));
  return taken.map((question) =>
    'answers' in question ? { ...question, answers: shuffled(question.answers, random) } : question,
  );
}

/** How many questions an attempt has. */
export function shownCount(questions: number, draw: number | null): number {
  return draw === null ? questions : Math.min(draw, questions);
}

/** A question as a student sees it before the answers are sent: nothing tells which are right. */
export interface AskedQuestion {
  id: string;
  type: QuestionType;
  text: string;
  /** Empty for true or false, which the screen names, and for an open question. */
  answers: { id: string; text: string }[];
}

export function asked(question: Question): AskedQuestion {
  return {
    id: question.id,
    type: question.type,
    text: question.text,
    answers: 'answers' in question ? question.answers.map(({ id, text }) => ({ id, text })) : [],
  };
}

/** What a question of a sent attempt shows (D5). */
export interface QuestionResult extends AskedQuestion {
  given: Given | null;
  /** Null for an open question. */
  right: boolean | null;
  grade: Grade | null;
  /** Null until the correct answers may be shown; empty for an open question. */
  correct: string[] | null;
  explanation: string;
}

export function resultOf(
  question: Question,
  answers: Answers,
  grades: Grades,
  { revealed }: { revealed: boolean },
): QuestionResult {
  return {
    ...asked(question),
    given: answers[question.id] ?? null,
    right: isRight(question, answers[question.id]),
    grade: grades[question.id] ?? null,
    correct: revealed ? [...correctOf(question)] : null,
    explanation: revealed ? question.explanation : '',
  };
}

/** The questions that keep the answers from being sent: nothing chosen, or an open answer too short. */
export function unanswered(
  questions: readonly Pick<AskedQuestion, 'id' | 'type'>[],
  answers: Answers,
): string[] {
  return questions
    .filter(({ id, type }) => {
      const given = answers[id];
      if (type !== 'open') return chosen(given).length === 0;
      return typeof given !== 'string' || given.trim().length < OPEN_ANSWER_MIN_LENGTH;
    })
    .map(({ id }) => id);
}
