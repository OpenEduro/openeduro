// Browser-safe: the quiz's editor, its grading and the student's screen (mockups QuizEditor, Grading, StudentQuiz;
// ADR 0055) import this file, so it takes only rules and types from the module, which checks everything again.
import type { GradesInput, QuizDetail, SaveQuizInput } from '@openeduro/quizzes';
import {
  ANSWERS_MAX,
  ANSWERS_MIN,
  ANSWER_MAX_LENGTH,
  ATTEMPTS_MAX,
  DEFAULT_SETTINGS,
  EXPLANATION_MAX_LENGTH,
  MARKS,
  MINUTES_MAX,
  PASS_MAX,
  QUESTION_MAX_LENGTH,
  QUESTION_MIN_LENGTH,
  type AskedQuestion,
  type Mark,
  type Question,
  type QuestionType,
  type QuizSettings,
} from '@openeduro/quizzes/rules';
import {
  daysNumber,
  errorNamed,
  lengthError,
  optionalLengthError,
  wholeNumberError,
  type CourseFieldError,
} from './course-forms';

// ---- The editor ----------------------------------------------------------------------------------------------------

export interface AnswerDraft {
  id: string;
  text: string;
  correct: boolean;
}

/** A question as it is typed: it keeps its answers while its type is one without them. */
export interface QuestionDraft {
  id: string;
  type: QuestionType;
  text: string;
  explanation: string;
  answers: AnswerDraft[];
  /** For true or false; empty until chosen. */
  correct: 'true' | 'false' | '';
}

export interface SettingsDraft {
  pass: string;
  minutes: string;
  attempts: string;
  /** Empty is every question. */
  draw: string;
  shuffle: boolean;
  /** An email about open answers to grade. */
  notify: boolean;
}

export interface QuizDraft {
  settings: SettingsDraft;
  questions: QuestionDraft[];
}

type NewId = () => string;

/** The mockup's rows of a new question: A–D, of which the empty ones are left out on saving. */
const NEW_ANSWERS = 4;

const emptyAnswer = (newId: NewId): AnswerDraft => ({ id: newId(), text: '', correct: false });

export function newQuestion(newId: NewId): QuestionDraft {
  return {
    id: newId(),
    type: 'single',
    text: '',
    explanation: '',
    answers: Array.from({ length: NEW_ANSWERS }, () => emptyAnswer(newId)),
    correct: '',
  };
}

function questionDraft(question: Question, newId: NewId): QuestionDraft {
  const { id, type, text, explanation } = question;
  return {
    id,
    type,
    text,
    explanation,
    answers: 'answers' in question ? question.answers : newQuestion(newId).answers,
    correct: question.type === 'boolean' ? (question.correct ? 'true' : 'false') : '',
  };
}

export function quizDraft(quiz: QuizDetail | null, newId: NewId): QuizDraft {
  const settings: QuizSettings = quiz?.settings ?? DEFAULT_SETTINGS;
  return {
    settings: {
      pass: String(settings.pass),
      minutes: String(settings.minutes),
      attempts: String(settings.attempts),
      draw: settings.draw === null ? '' : String(settings.draw),
      shuffle: settings.shuffle,
      notify: settings.notify,
    },
    questions: (quiz?.questions ?? []).map((question) => questionDraft(question, newId)),
  };
}

/** The question with another type; one correct answer stays when only one may be. */
export function withType(question: QuestionDraft, type: QuestionType): QuestionDraft {
  if (type !== 'single') return { ...question, type };
  const first = question.answers.find(({ correct }) => correct)?.id;
  return {
    ...question,
    type,
    answers: question.answers.map((answer) => ({ ...answer, correct: answer.id === first })),
  };
}

/** Marks an answer: the only correct one of a single choice, or one of several. */
export function withCorrect(
  question: QuestionDraft,
  answerId: string,
  correct: boolean,
): QuestionDraft {
  return {
    ...question,
    answers: question.answers.map((answer) =>
      answer.id === answerId
        ? { ...answer, correct }
        : question.type === 'single'
          ? { ...answer, correct: false }
          : answer,
    ),
  };
}

export const mayAddAnswer = ({ answers }: QuestionDraft): boolean => answers.length < ANSWERS_MAX;
export const mayRemoveAnswer = ({ answers }: QuestionDraft): boolean =>
  answers.length > ANSWERS_MIN;

export function withNewAnswer(question: QuestionDraft, newId: NewId): QuestionDraft {
  return mayAddAnswer(question)
    ? { ...question, answers: [...question.answers, emptyAnswer(newId)] }
    : question;
}

export function withoutAnswer(question: QuestionDraft, answerId: string): QuestionDraft {
  return mayRemoveAnswer(question)
    ? { ...question, answers: question.answers.filter(({ id }) => id !== answerId) }
    : question;
}

/** "A" for the first answer. */
export const answerLetter = (index: number): string => String.fromCharCode(65 + index);

/** The error of a field: a shared one of the course screens, or one of the quiz's own. */
export type QuizFieldError =
  | (CourseFieldError & { own?: undefined })
  | { own: 'twoAnswers' | 'markCorrect' | 'correctEmpty' }
  | { own: 'poolSize'; values: { max: number } };

export type SettingField = 'pass' | 'minutes' | 'attempts' | 'draw';
/** `answers` is about the marks; an answer's own error has its id. */
export type QuestionErrors = Partial<Record<'text' | 'explanation' | 'answers', QuizFieldError>> & {
  byAnswer?: Record<string, QuizFieldError>;
};

export interface QuizErrors {
  settings: Partial<Record<SettingField, QuizFieldError>>;
  /** By question; those without errors are left out. */
  questions: Record<string, QuestionErrors>;
}

function drawError(value: string, count: number): QuizFieldError | undefined {
  const error = wholeNumberError(value, {
    min: 1,
    max: Math.max(count, 1),
    unit: 'value',
    optional: true,
  });
  return error?.key === 'valueMax' ? { own: 'poolSize', values: { max: count } } : error;
}

const filled = ({ text }: AnswerDraft): boolean => text.trim() !== '';

function choiceErrors({ answers }: QuestionDraft): QuestionErrors {
  const byAnswer: Record<string, QuizFieldError> = {};
  for (const { id, text } of answers) {
    const error = optionalLengthError(text, ANSWER_MAX_LENGTH);
    if (error) byAnswer[id] = error;
  }
  const missing = Math.max(0, ANSWERS_MIN - answers.filter(filled).length);
  for (const { id } of answers.filter((answer) => !filled(answer)).slice(0, missing)) {
    byAnswer[id] = { own: 'twoAnswers' };
  }
  const marked = answers.filter(({ correct }) => correct);
  const blank = marked.find((answer) => !filled(answer));
  if (blank) byAnswer[blank.id] = { own: 'correctEmpty' };
  return {
    ...(Object.keys(byAnswer).length > 0 ? { byAnswer } : {}),
    ...(marked.length === 0 ? { answers: { own: 'markCorrect' } } : {}),
  };
}

export function questionErrors(question: QuestionDraft): QuestionErrors {
  const text = lengthError(question.text, QUESTION_MIN_LENGTH, QUESTION_MAX_LENGTH);
  const explanation = optionalLengthError(question.explanation, EXPLANATION_MAX_LENGTH);
  return {
    ...(text ? { text } : {}),
    ...(explanation ? { explanation } : {}),
    ...(question.type === 'single' || question.type === 'multi' ? choiceErrors(question) : {}),
    ...(question.type === 'boolean' && question.correct === ''
      ? { answers: { own: 'markCorrect' } }
      : {}),
  };
}

export function quizErrors({ settings, questions }: QuizDraft): QuizErrors {
  const whole = (value: string, max: number) =>
    wholeNumberError(value, { min: 0, max, unit: 'value' });
  const fields: Record<SettingField, QuizFieldError | undefined> = {
    pass: whole(settings.pass, PASS_MAX),
    minutes: whole(settings.minutes, MINUTES_MAX),
    attempts: whole(settings.attempts, ATTEMPTS_MAX),
    draw: drawError(settings.draw, questions.length),
  };
  return {
    settings: Object.fromEntries(Object.entries(fields).filter(([, error]) => error)),
    questions: Object.fromEntries(
      questions
        .map((question) => [question.id, questionErrors(question)] as const)
        .filter(([, errors]) => Object.keys(errors).length > 0),
    ),
  };
}

export const hasQuizErrors = ({ settings, questions }: QuizErrors): boolean =>
  Object.keys(settings).length > 0 || Object.keys(questions).length > 0;

function questionPayload(draft: QuestionDraft): Question {
  const base = { id: draft.id, text: draft.text.trim(), explanation: draft.explanation.trim() };
  if (draft.type === 'open') return { ...base, type: 'open' };
  if (draft.type === 'boolean') {
    return { ...base, type: 'boolean', correct: draft.correct === 'true' };
  }
  const answers = draft.answers
    .filter(filled)
    .map((answer) => ({ ...answer, text: answer.text.trim() }));
  return { ...base, type: draft.type, answers };
}

/** What `saveQuiz` and the preview get, for a draft without errors. */
export function quizPayload({
  settings,
  questions,
}: QuizDraft): Omit<SaveQuizInput, 'revision'> & { questions: Question[]; settings: QuizSettings } {
  return {
    settings: {
      pass: daysNumber(settings.pass),
      minutes: daysNumber(settings.minutes),
      attempts: daysNumber(settings.attempts),
      draw: settings.draw.trim() === '' ? null : daysNumber(settings.draw),
      shuffle: settings.shuffle,
      notify: settings.notify,
    },
    questions: questions.map(questionPayload),
  };
}

// ---- Refusals ------------------------------------------------------------------------------------------------------

const REFUSALS = [
  'conflict',
  'not-found',
  'not-available',
  'passed',
  'waiting',
  'no-attempts',
  'too-many',
  'sent',
  'incomplete',
  'not-needed',
] as const;
export type QuizRefusal = (typeof REFUSALS)[number] | 'unexpected';

/** The module's refusal, by name: this file cannot import its class. `items` are the questions it is about. */
export function quizRefusal(error: unknown): { refusal: QuizRefusal; items: string[] } {
  const refusal = errorNamed(error, 'QuizError');
  const code = REFUSALS.find((each) => each === refusal?.code);
  const items = Array.isArray(refusal?.items) ? refusal.items : [];
  return {
    refusal: code ?? 'unexpected',
    items: items.filter((item): item is string => typeof item === 'string'),
  };
}

// ---- Grading -------------------------------------------------------------------------------------------------------

export interface GradeDraft {
  mark: Mark | '';
  comment: string;
}

export const markOf = (value: string): Mark | '' => MARKS.find((mark) => mark === value) ?? '';

/** The open answers without a mark. */
export const ungraded = (drafts: Readonly<Record<string, GradeDraft>>): string[] =>
  Object.entries(drafts)
    .filter(([, { mark }]) => mark === '')
    .map(([id]) => id);

export function gradesPayload(drafts: Readonly<Record<string, GradeDraft>>): GradesInput {
  return Object.fromEntries(
    Object.entries(drafts).flatMap(([id, { mark, comment }]) =>
      mark === '' ? [] : [[id, { mark, comment: comment.trim() }]],
    ),
  );
}

export const gradingPath = (courseId: string): string => `/admin/courses/${courseId}/grading`;

/** What is graded: the work for assignments (ADR 0056) or the attempts at quizzes. */
export const GRADING_KINDS = ['assignments', 'quizzes'] as const;
export type GradingKind = (typeof GRADING_KINDS)[number];

export interface GradingState {
  /** Null when the address does not say: the page chooses. */
  kind: GradingKind | null;
  all: boolean;
  page: number;
  attemptId: string | null;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function gradingState(params: Record<string, string | string[] | undefined>): GradingState {
  const page = Number.parseInt(String(params.page), 10);
  const attempt = String(params.attempt);
  return {
    kind: GRADING_KINDS.find((kind) => kind === params.kind) ?? null,
    all: params.show === 'all',
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
    attemptId: UUID.test(attempt) ? attempt : null,
  };
}

export function gradingHref(
  courseId: string,
  { kind, all, page, attemptId }: Partial<GradingState>,
): string {
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (all) params.set('show', 'all');
  if (page && page > 1) params.set('page', String(page));
  if (attemptId) params.set('attempt', attemptId);
  const search = params.toString();
  return `${gradingPath(courseId)}${search ? `?${search}` : ''}`;
}

// ---- The student's screen ------------------------------------------------------------------------------------------

/** "24:10", or "1:05:00" from an hour up; never below zero, and a started second counts as whole. */
export function countdown(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const two = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${two(minutes)}:${two(seconds % 60)}`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)}:${two(seconds % 60)}`;
}

/** The minutes left that a screen reader is told about. */
export const TOLD_MINUTES = [5, 1] as const;

/** Which of them applies now: the smallest not yet passed; null while there is more time. */
export function toldMinutes(milliseconds: number): number | null {
  return TOLD_MINUTES.findLast((minutes) => milliseconds <= minutes * 60_000) ?? null;
}

/** An answer's text as a list of choices shows it; true or false are named by the screen. */
export function choiceList(
  question: Pick<AskedQuestion, 'type' | 'answers'>,
  names: { yes: string; no: string },
): { id: string; text: string }[] {
  return question.type === 'boolean'
    ? [
        { id: 'true', text: names.yes },
        { id: 'false', text: names.no },
      ]
    : question.answers;
}
