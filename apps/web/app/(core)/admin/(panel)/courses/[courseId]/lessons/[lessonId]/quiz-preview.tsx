'use client';

import {
  asked,
  outcomeOf,
  questionsFor,
  resultOf,
  scoreOf,
  unanswered,
  type Answers,
  type Question,
  type QuizSettings,
} from '@openeduro/quizzes/rules';
import { Alert, Button, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QuizAnswers, QuizQuestions, QuizResult } from '../../../../../../quiz-parts';

const random = (limit: number) => Math.floor(Math.random() * limit);

/** "Podgląd jako kursant" (D8): the quiz as in the student area, checked here; nothing is saved. */
export function QuizPreview({
  questions,
  settings,
}: {
  questions: readonly Question[];
  settings: QuizSettings;
}) {
  const t = useTranslations('web.quizEditor');
  const tQuiz = useTranslations('web.quiz');
  const draw = () => questionsFor(questions, settings, random);
  const [shown, setShown] = useState<Question[]>(draw);
  const [answers, setAnswers] = useState<Answers>({});
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set());
  const [checked, setChecked] = useState(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const resultRef = useRef<HTMLHeadingElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [rounds, setRounds] = useState(0);
  useEffect(() => {
    if (checked) resultRef.current?.focus();
    else if (rounds > 0) headingRef.current?.focus();
  }, [checked, rounds]);

  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missing = unanswered(shown, answers);
    setErrors(new Set(missing));
    if (missing.length > 0) focusFirstInvalid();
    else setChecked(true);
  }

  function again() {
    setShown(draw());
    setAnswers({});
    setChecked(false);
    setRounds((count) => count + 1);
  }

  const score = scoreOf(shown, answers);
  const status = outcomeOf(score, settings.pass);
  return (
    <div className="flex w-full flex-col gap-4 p-4 sm:p-8">
      <Alert tone="info">{t('previewNote')}</Alert>
      {checked ? (
        <>
          <QuizResult
            attempt={{
              status,
              percent: score.percent,
              pass: settings.pass,
              pending: score.pending,
              revealed: true,
            }}
            unlimited={settings.attempts === 0}
            headingRef={resultRef}
          >
            <div>
              <Button onClick={again}>{t('previewAgain')}</Button>
            </div>
          </QuizResult>
          <h2 className="text-lg font-semibold">{tQuiz('answersTitle')}</h2>
          <QuizAnswers
            waiting={status === 'waiting'}
            questions={shown.map((each) => resultOf(each, answers, {}, { revealed: true }))}
          />
        </>
      ) : (
        <form ref={formRef} noValidate onSubmit={check} className="flex flex-col gap-4">
          <h2 ref={headingRef} tabIndex={-1} className="sr-only">
            {t('preview')}
          </h2>
          <QuizQuestions
            questions={shown.map(asked)}
            answers={answers}
            errors={errors}
            onChange={(id, given) => {
              setAnswers((current) => ({ ...current, [id]: given }));
              setErrors((current) => new Set([...current].filter((each) => each !== id)));
            }}
          />
          <div className="flex justify-end">
            <Button type="submit">{t('previewCheck')}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
