'use client';

import {
  ANSWER_MAX_LENGTH,
  EXPLANATION_MAX_LENGTH,
  OPEN_ANSWER_MAX_LENGTH,
  OPEN_ANSWER_MIN_LENGTH,
  QUESTION_MAX_LENGTH,
  QUESTION_TYPES,
} from '@openeduro/quizzes/rules';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  FormField,
  Input,
  RadioCards,
  Select,
  Textarea,
} from '@openeduro/ui';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useState, type Ref } from 'react';
import {
  answerLetter,
  mayAddAnswer,
  mayRemoveAnswer,
  withCorrect,
  withNewAnswer,
  withType,
  withoutAnswer,
  type QuestionDraft,
  type QuestionErrors,
  type QuizFieldError,
} from '../../../../../../../../lib/quiz-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { useCourseErrorText } from '../../../form-errors';

/** The text of an error of the quiz's editor: its own, or one shared with the course screens. */
export function useQuizErrorText(): (error: QuizFieldError | undefined) => string | undefined {
  const t = useTranslations('web.quizEditor.errors');
  const shared = useCourseErrorText();
  return useCallback(
    (error: QuizFieldError | undefined) => {
      if (!error) return undefined;
      if (!error.own) return shared(error);
      return error.own === 'poolSize' ? t('poolSize', error.values) : t(error.own);
    },
    [t, shared],
  );
}

/** The right column of mockup `QuizEditor`: one question with its answers. */
export function QuestionForm({
  question,
  number,
  errors,
  textRef,
  onChange,
  onRemove,
}: {
  question: QuestionDraft;
  number: number;
  errors: QuestionErrors;
  textRef: Ref<HTMLTextAreaElement>;
  onChange: (question: QuestionDraft) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('web.quizEditor');
  const errorText = useQuizErrorText();
  const ids = useId();
  const { type } = question;
  return (
    <Card aria-labelledby={`${ids}-title`}>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle id={`${ids}-title`}>{t('question', { number })}</CardTitle>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {t('remove')}
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <FormField
          id={`${ids}-text`}
          label={<RequiredLabel>{t('text')}</RequiredLabel>}
          hint={t('textHint')}
          error={errorText(errors.text)}
        >
          {(field) => (
            <Textarea
              {...field}
              ref={textRef}
              required
              maxLength={QUESTION_MAX_LENGTH}
              value={question.text}
              onChange={(event) => onChange({ ...question, text: event.target.value })}
            />
          )}
        </FormField>
        <FormField id={`${ids}-type`} label={<RequiredLabel>{t('type')}</RequiredLabel>}>
          {(field) => (
            <Select
              {...field}
              className="sm:max-w-xs"
              value={type}
              onChange={(event) => {
                const next = QUESTION_TYPES.find((each) => each === event.target.value);
                if (next) onChange(withType(question, next));
              }}
            >
              {QUESTION_TYPES.map((each) => (
                <option key={each} value={each}>
                  {t(`types.${each}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {type === 'single' || type === 'multi' ? (
          <ChoiceAnswers question={question} errors={errors} onChange={onChange} />
        ) : null}
        {type === 'boolean' ? (
          <TrueOrFalse question={question} errors={errors} onChange={onChange} />
        ) : null}
        {type === 'open' ? (
          <p className="text-sm text-text-secondary">
            {t('openNote', { min: OPEN_ANSWER_MIN_LENGTH, max: OPEN_ANSWER_MAX_LENGTH })}
          </p>
        ) : null}
        <FormField
          id={`${ids}-explanation`}
          label={t('explanation')}
          hint={t('explanationHint')}
          error={errorText(errors.explanation)}
        >
          {(field) => (
            <Textarea
              {...field}
              maxLength={EXPLANATION_MAX_LENGTH}
              value={question.explanation}
              onChange={(event) => onChange({ ...question, explanation: event.target.value })}
            />
          )}
        </FormField>
      </CardContent>
    </Card>
  );
}

interface AnswersProps {
  question: QuestionDraft;
  errors: QuestionErrors;
  onChange: (question: QuestionDraft) => void;
}

function ChoiceAnswers({ question, errors, onChange }: AnswersProps) {
  const t = useTranslations('web.quizEditor');
  const errorText = useQuizErrorText();
  const ids = useId();
  const single = question.type === 'single';
  // A new answer takes the focus, and so does the neighbour of a removed one.
  const [focus, setFocus] = useState<{ id: string }>();
  useEffect(() => {
    if (focus) document.getElementById(`${ids}-input-${focus.id}`)?.focus();
  }, [focus, ids]);
  const markError = errorText(errors.answers);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-sm font-medium">
        <RequiredLabel>{t(single ? 'answersSingle' : 'answersMulti')}</RequiredLabel>
      </legend>
      {question.answers.map((answer, index) => {
        const letter = answerLetter(index);
        const error = errorText(errors.byAnswer?.[answer.id]);
        const mark = {
          'aria-label': t('correctAnswer', { letter }),
          // The first mark takes the focus for all of them.
          'aria-invalid': (markError !== undefined && index === 0) || undefined,
          'aria-describedby': markError && index === 0 ? `${ids}-marks` : undefined,
          checked: answer.correct,
        };
        return (
          <div key={answer.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              {single ? (
                <input
                  type="radio"
                  name={`${ids}-correct`}
                  {...mark}
                  onChange={() => onChange(withCorrect(question, answer.id, true))}
                  className="size-5 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                />
              ) : (
                <Checkbox
                  {...mark}
                  onCheckedChange={(state) =>
                    onChange(withCorrect(question, answer.id, state === true))
                  }
                />
              )}
              <span aria-hidden="true" className="w-4 text-sm font-medium text-text-secondary">
                {letter}
              </span>
              <Input
                id={`${ids}-input-${answer.id}`}
                aria-label={t('answer', { letter })}
                invalid={error !== undefined}
                aria-describedby={error ? `${ids}-${answer.id}` : undefined}
                maxLength={ANSWER_MAX_LENGTH}
                value={answer.text}
                onChange={(event) =>
                  onChange({
                    ...question,
                    answers: question.answers.map((each) =>
                      each.id === answer.id ? { ...each, text: event.target.value } : each,
                    ),
                  })
                }
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('removeAnswer', { letter })}
                disabled={!mayRemoveAnswer(question)}
                onClick={() => {
                  onChange(withoutAnswer(question, answer.id));
                  const next = question.answers[index + 1] ?? question.answers[index - 1];
                  if (next) setFocus({ id: next.id });
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
            {error ? (
              <p id={`${ids}-${answer.id}`} className="pl-15 text-sm text-danger-foreground">
                {error}
              </p>
            ) : null}
          </div>
        );
      })}
      {markError ? (
        <p id={`${ids}-marks`} className="text-sm text-danger-foreground">
          {markError}
        </p>
      ) : null}
      {single ? null : <p className="text-sm text-text-secondary">{t('answersMultiHint')}</p>}
      {mayAddAnswer(question) ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const next = withNewAnswer(question, () => crypto.randomUUID());
              onChange(next);
              const added = next.answers.at(-1);
              if (added) setFocus({ id: added.id });
            }}
          >
            {t('addAnswer')}
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}

function TrueOrFalse({ question, errors, onChange }: AnswersProps) {
  const t = useTranslations('web.quizEditor');
  const tQuiz = useTranslations('web.quiz');
  const errorText = useQuizErrorText();
  const ids = useId();
  const error = errorText(errors.answers);
  return (
    <div className="flex flex-col gap-2">
      <span id={`${ids}-label`} className="text-sm font-medium">
        <RequiredLabel>{t('booleanTitle')}</RequiredLabel>
      </span>
      <RadioCards
        aria-labelledby={`${ids}-label`}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error ? `${ids}-error` : undefined}
        value={question.correct}
        onValueChange={(value) =>
          onChange({ ...question, correct: value === 'true' ? 'true' : 'false' })
        }
        options={[
          { value: 'true', title: tQuiz('yes') },
          { value: 'false', title: tQuiz('no') },
        ]}
        className="sm:grid-cols-2"
      />
      {error ? (
        <p id={`${ids}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}
