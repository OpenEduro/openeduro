'use client';

import type { AskedQuestion, QuestionResult, SentAttempt } from '@openeduro/quizzes';
import {
  OPEN_ANSWER_MAX_LENGTH,
  OPEN_ANSWER_MIN_LENGTH,
  isAnswered,
  type Answers,
  type Given,
} from '@openeduro/quizzes/rules';
import { Badge, Checkbox, cn, RadioCards, Textarea, type BadgeProps } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { choiceList } from '../../lib/quiz-forms';

// A quiz as its student sees it (mockup StudentQuiz, ADR 0055): shared by the student area, the editor's preview and
// the grading. Messages live under `web.quiz`.

/** The questions with their controls; `errors` holds the questions that keep the answers from being sent. */
export function QuizQuestions({
  questions,
  answers,
  errors,
  onChange,
}: {
  questions: readonly AskedQuestion[];
  answers: Answers;
  errors: ReadonlySet<string>;
  onChange: (questionId: string, given: Given) => void;
}) {
  return (
    <ol className="flex flex-col gap-4">
      {questions.map((question, index) => (
        <li key={question.id}>
          <QuestionField
            question={question}
            number={index + 1}
            total={questions.length}
            given={answers[question.id]}
            invalid={errors.has(question.id)}
            onChange={(given) => onChange(question.id, given)}
          />
        </li>
      ))}
    </ol>
  );
}

const questionCard = 'flex flex-col gap-3 rounded-xl border border-border bg-surface p-5';

function QuestionField({
  question,
  number,
  total,
  given,
  invalid,
  onChange,
}: {
  question: AskedQuestion;
  number: number;
  total: number;
  given: Given | undefined;
  invalid: boolean;
  onChange: (given: Given) => void;
}) {
  const t = useTranslations('web.quiz');
  const ids = useId();
  const titleId = `${ids}-title`;
  const errorId = `${ids}-error`;
  const hintId = `${ids}-hint`;
  const chosen = Array.isArray(given) ? given : [];
  const choices = choiceList(question, { yes: t('yes'), no: t('no') });
  const open = question.type === 'open';
  const hint =
    question.type === 'multi'
      ? t('chooseMany')
      : open
        ? t('openHint', { min: OPEN_ANSWER_MIN_LENGTH })
        : null;
  const describedBy = [hint ? hintId : '', invalid ? errorId : ''].filter(Boolean).join(' ');
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={question.type === 'multi' ? describedBy : undefined}
      className={questionCard}
    >
      <div id={titleId} className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">{t('question', { number, total })}</span>
        <span className="font-medium text-pretty whitespace-pre-line">{question.text}</span>
      </div>
      {question.type === 'multi' ? (
        <ul className="flex flex-col gap-2">
          {choices.map(({ id, text }, index) => (
            <li key={id}>
              <label className="flex items-start gap-3 rounded-lg border border-control-border bg-surface p-3 text-sm hover:bg-surface-muted has-data-[state=checked]:border-primary">
                <Checkbox
                  checked={chosen.includes(id)}
                  aria-invalid={(invalid && index === 0) || undefined}
                  aria-describedby={index === 0 ? describedBy : undefined}
                  onCheckedChange={(state) =>
                    onChange(
                      state === true ? [...chosen, id] : chosen.filter((other) => other !== id),
                    )
                  }
                />
                <span className="text-pretty">{text}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : open ? (
        <Textarea
          aria-labelledby={titleId}
          aria-describedby={describedBy}
          invalid={invalid}
          maxLength={OPEN_ANSWER_MAX_LENGTH}
          value={typeof given === 'string' ? given : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <RadioCards
          aria-labelledby={titleId}
          aria-describedby={invalid ? errorId : undefined}
          aria-invalid={invalid || undefined}
          value={chosen[0] ?? ''}
          onValueChange={(id) => onChange([id])}
          options={choices.map(({ id, text }) => ({ value: id, title: text }))}
        />
      )}
      {hint ? (
        <p id={hintId} className="text-sm text-text-secondary">
          {hint}
        </p>
      ) : null}
      {invalid ? (
        <p id={errorId} className="text-sm text-danger-foreground">
          {open ? t('openShort', { min: OPEN_ANSWER_MIN_LENGTH }) : t('choose')}
        </p>
      ) : null}
    </div>
  );
}

const TONES = {
  passed: 'border-success-foreground bg-success-background text-success-foreground',
  failed: 'border-warning-foreground bg-warning-background text-warning-foreground',
  waiting: 'border-info-foreground bg-info-background text-info-foreground',
} as const;

/** The result of a sent attempt, and what the student can do next. */
export function QuizResult({
  attempt,
  unlimited,
  headingRef,
  children,
}: {
  attempt: Pick<SentAttempt, 'status' | 'percent' | 'pass' | 'pending' | 'revealed'>;
  /** Without a limit of attempts the correct answers show only after passing. */
  unlimited: boolean;
  headingRef?: React.Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const t = useTranslations('web.quiz');
  const { status, percent, pass, pending, revealed } = attempt;
  return (
    <section className={cn('flex flex-col gap-3 rounded-xl border p-5', TONES[status])}>
      <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
        {t(status, { percent })}
      </h2>
      <p>{t(`${status}Text`, { percent, pass })}</p>
      {status !== 'waiting' && pending > 0 ? <p>{t('pendingText', { count: pending })}</p> : null}
      {!revealed ? <p>{t(unlimited ? 'hiddenUnlimited' : 'hiddenText')}</p> : null}
      {children}
    </section>
  );
}

type AnswerState = 'right' | 'wrong' | 'full' | 'half' | 'none' | 'pending' | 'ungraded' | 'empty';

const BADGES: Record<AnswerState, NonNullable<BadgeProps['variant']>> = {
  right: 'success',
  full: 'success',
  half: 'warning',
  wrong: 'danger',
  none: 'danger',
  empty: 'danger',
  pending: 'info',
  ungraded: 'neutral',
};

function answerState(result: QuestionResult, waiting: boolean): AnswerState {
  if (!isAnswered(result, result.given ?? undefined)) return 'empty';
  if (result.type !== 'open') return result.right ? 'right' : 'wrong';
  return result.grade?.mark ?? (waiting ? 'pending' : 'ungraded');
}

/** "Twoje odpowiedzi": each question with what was chosen or written, its mark and, once shown, what is correct. */
export function QuizAnswers({
  questions,
  waiting,
  own = true,
  controls,
}: {
  questions: readonly QuestionResult[];
  /** Whether the result depends on the open answers' grades; else one without a grade needs none. */
  waiting: boolean;
  /** The student's own; in the grading the creator reads another person's. */
  own?: boolean;
  /** What the grading shows under an open answer. */
  controls?: (question: QuestionResult) => ReactNode;
}) {
  const t = useTranslations('web.quiz');
  return (
    <ol className="flex flex-col gap-4">
      {questions.map((question, index) => {
        const state = answerState(question, waiting);
        const extra = controls?.(question);
        return (
          <li key={question.id} className={questionCard}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm text-text-secondary">
                  {t('question', { number: index + 1, total: questions.length })}
                </span>
                <span className="font-medium text-pretty whitespace-pre-line">{question.text}</span>
              </div>
              <Badge variant={BADGES[state]}>{t(`marks.${state}`)}</Badge>
            </div>
            <GivenAnswer question={question} own={own} />
            {question.explanation ? (
              <p className="text-sm text-pretty whitespace-pre-line text-text-secondary">
                <span className="font-medium text-text-primary">{t('explanation')}: </span>
                {question.explanation}
              </p>
            ) : null}
            {extra}
            {!extra && question.grade?.comment ? (
              <p className="rounded-lg bg-surface-muted p-3 text-sm text-pretty whitespace-pre-line">
                <span className="font-medium">{t('comment')}: </span>
                {question.grade.comment}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function GivenAnswer({ question, own }: { question: QuestionResult; own: boolean }) {
  const t = useTranslations('web.quiz');
  const { given, correct } = question;
  const mine = t(own ? 'given' : 'givenBy');
  if (question.type === 'open') {
    return typeof given === 'string' && given.trim() !== '' ? (
      <blockquote
        aria-label={mine}
        className="border-l-2 border-border pl-3 text-sm wrap-anywhere whitespace-pre-line"
      >
        {given}
      </blockquote>
    ) : null;
  }
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {choiceList(question, { yes: t('yes'), no: t('no') }).map(({ id, text }) => {
        const chosen = Array.isArray(given) && given.includes(id);
        const notes = [chosen ? mine : null, correct?.includes(id) ? t('correct') : null].filter(
          (note) => note !== null,
        );
        return (
          <li
            key={id}
            className={cn(
              'flex flex-wrap items-baseline justify-between gap-2 rounded-lg border px-3 py-2',
              chosen ? 'border-primary' : 'border-border',
            )}
          >
            <span className={cn('min-w-0 text-pretty', chosen && 'font-medium')}>{text}</span>
            {notes.length > 0 ? (
              <span className="text-xs text-text-secondary">{notes.join(' · ')}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
