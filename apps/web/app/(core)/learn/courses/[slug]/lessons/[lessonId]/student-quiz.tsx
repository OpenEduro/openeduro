'use client';

import type { OpenAttempt, StudentQuiz } from '@openeduro/quizzes';
import { unanswered, type Answers, type Given } from '@openeduro/quizzes/rules';
import { Alert, Button, Link, useFocusFirstInvalid } from '@openeduro/ui';
import { Timer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { countdown, toldMinutes, type QuizRefusal } from '../../../../../../../lib/quiz-forms';
import { sendOnLeave } from '../../../../../../../lib/send-on-leave';
import { QuizAnswers, QuizQuestions, QuizResult } from '../../../../../quiz-parts';
import { useLeaveWarning } from '../../../../../admin/media-ui';
import { saveQuizAnswersAction, sendQuizAction, startQuizAction } from './quiz-actions';

/** The pause after an answer before it is saved. */
const SAVE_DELAY_MS = 800;
/** Saves the last answers of a student who leaves (`learn/api/quiz-answers/route.ts`). */
const LEAVE_PATH = '/learn/api/quiz-answers';
/** Refused saves are tried again after this long. */
const RETRY_DELAY_MS = 5000;

const NOTICES = ['too-many', 'not-available'] as const;
const noticeOf = (refusal: QuizRefusal | undefined) =>
  NOTICES.find((notice) => notice === refusal) ?? 'unexpected';

/**
 * Mockup `StudentQuiz` (ADR 0055): the rules and "Rozpocznij quiz", then the questions with the time left, then the
 * result with the answers. The server keeps the attempt, its time and its answers; this screen shows them.
 */
export function StudentQuizView({
  quiz,
  courseId,
  lessonId,
  programHref,
  now,
  preview,
}: {
  quiz: StudentQuiz;
  courseId: string;
  lessonId: string;
  programHref: string;
  /** When the server read the quiz: the time left is counted from it, whatever this device's clock says. */
  now: number;
  /** The platform's team looking at the course. */
  preview: boolean;
}) {
  const t = useTranslations('web.quiz');
  const router = useRouter();
  const [refusal, setRefusal] = useState<QuizRefusal>();
  const [starting, setStarting] = useState(false);
  const [started, setStarted] = useState(false);
  const { open, last } = quiz;
  const resultRef = useRef<HTMLHeadingElement>(null);
  // The attempt just sent here: its result takes the focus once the server shows it.
  const [sentId, setSentId] = useState<string>();
  useEffect(() => {
    if (sentId && last?.id === sentId) resultRef.current?.focus();
  }, [sentId, last?.id]);

  // Coming back with the browser's Back shows an old copy of the page: the answers and the time are read again.
  const running = open !== null;
  const runningRef = useRef(running);
  useEffect(() => {
    if (runningRef.current) router.refresh();
  }, [router]);

  const onSent = useCallback(
    (attemptId: string) => {
      setSentId(attemptId);
      router.refresh();
    },
    [router],
  );

  if (open) {
    return (
      <RunningQuiz
        key={open.id}
        quiz={quiz}
        attempt={open}
        remaining={open.endsAt ? open.endsAt.getTime() - now : null}
        takeFocus={started}
        onSent={onSent}
      />
    );
  }

  async function start() {
    if (starting) return;
    setStarting(true);
    setRefusal(undefined);
    const result = await startQuizAction({ courseId, lessonId }).catch(() => null);
    setStarting(false);
    const refused = result?.ok ? undefined : result?.refusal;
    if (result?.ok) setStarted(true);
    // Another tab got further: the page shows where the quiz is now.
    if (result?.ok || refused === 'passed' || refused === 'waiting' || refused === 'no-attempts') {
      router.refresh();
      return;
    }
    setRefusal(refused ?? 'unexpected');
  }

  if (quiz.questions === 0 && !last) return <Alert tone="info">{t('empty')}</Alert>;
  const canStart = quiz.refusal === null && !preview;
  const startButton = canStart ? (
    <Button onClick={start} aria-busy={starting || undefined}>
      {t(last ? 'again' : 'start')}
    </Button>
  ) : null;
  return (
    <div className="flex flex-col gap-5">
      {refusal ? <Alert tone="error">{t(`refusals.${noticeOf(refusal)}`)}</Alert> : null}
      {preview ? <Alert tone="info">{t('preview')}</Alert> : null}
      {last ? (
        <QuizResult attempt={last} unlimited={quiz.attempts === null} headingRef={resultRef}>
          {quiz.refusal === 'no-attempts' ? <p>{t('refusals.no-attempts')}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            {startButton}
            <Button variant="outline" asChild>
              <Link href={programHref}>{t('back')}</Link>
            </Button>
          </div>
        </QuizResult>
      ) : null}
      {quiz.refusal === null ? (
        <section className="flex flex-col gap-4 rounded-xl border border-border p-5">
          <QuizRules quiz={quiz} />
          {quiz.minutes > 0 ? <p className="text-sm text-text-secondary">{t('timeNote')}</p> : null}
          {last ? null : <div>{startButton}</div>}
        </section>
      ) : null}
      {last ? (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t('answersTitle')}</h2>
          <QuizAnswers questions={last.questions} waiting={last.status === 'waiting'} />
        </section>
      ) : null}
    </div>
  );
}

function QuizRules({ quiz }: { quiz: StudentQuiz }) {
  const t = useTranslations('web.quiz.intro');
  const { attempts, attemptsLeft } = quiz;
  const rules = [
    t('questions', { count: quiz.questions }),
    t('pass', { pass: quiz.pass }),
    quiz.minutes > 0 ? t('minutes', { count: quiz.minutes }) : t('noTime'),
    attempts === null || attemptsLeft === null
      ? t('noLimit')
      : attemptsLeft === attempts
        ? t('attempts', { count: attempts })
        : t('left', { count: attemptsLeft }),
  ];
  return (
    <ul aria-label={t('label')} className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium">
      {rules.map((rule) => (
        <li key={rule}>{rule}</li>
      ))}
    </ul>
  );
}

/** The time left, counted from what the server said last; null without a limit. */
function useTimeLeft(remaining: number | null): number | null {
  const [left, setLeft] = useState(remaining);
  useEffect(() => {
    if (remaining === null) return;
    const end = Date.now() + remaining;
    const timer = setInterval(() => setLeft(end - Date.now()), 500);
    return () => clearInterval(timer);
  }, [remaining]);
  return left;
}

type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed';

function RunningQuiz({
  quiz,
  attempt,
  remaining,
  takeFocus,
  onSent,
}: {
  quiz: StudentQuiz;
  attempt: OpenAttempt;
  remaining: number | null;
  /** Started here just now, so the button that had the focus is gone. */
  takeFocus: boolean;
  onSent: (attemptId: string) => void;
}) {
  const t = useTranslations('web.quiz');
  // What was answered here lies over what the server knows, which a refresh brings up to date (another tab, Back).
  const [given, setGiven] = useState<Answers>({});
  const answers = { ...attempt.answers, ...given };
  const givenRef = useRef(given);
  /** The questions whose answers still have to be saved: only those are sent, so no tab undoes another's work. */
  const unsavedRef = useRef(new Set<string>());
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState<SaveState>('idle');
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<QuizRefusal>();
  /** Counts the reasons to save: an answer, or a send that did not get through. */
  const [saves, setSaves] = useState(0);
  const [lateSends, setLateSends] = useState(0);
  const sendingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const left = useTimeLeft(remaining);
  const over = left !== null && left <= 0;
  const attemptId = attempt.id;
  useLeaveWarning(saving === 'unsaved' || saving === 'failed');

  useEffect(() => {
    if (takeFocus) headingRef.current?.focus();
  }, [takeFocus]);

  function change(questionId: string, answer: Given) {
    givenRef.current = { ...givenRef.current, [questionId]: answer };
    unsavedRef.current.add(questionId);
    setGiven(givenRef.current);
    setSaving('unsaved');
    setSaves((count) => count + 1);
    setErrors((current) => new Set([...current].filter((id) => id !== questionId)));
  }

  const unsaved = useCallback(
    (): Answers =>
      Object.fromEntries(
        Object.entries(givenRef.current).filter(([id]) => unsavedRef.current.has(id)),
      ),
    [],
  );

  // Saves a moment after the last change, and again while a save does not get through.
  useEffect(() => {
    if (saves === 0) return;
    let timer: ReturnType<typeof setTimeout>;
    let stale = false;
    const save = async () => {
      // A send that fails asks for a save again.
      if (sendingRef.current || unsavedRef.current.size === 0) return;
      setSaving('saving');
      const answers = unsaved();
      const result = await saveQuizAnswersAction({ attemptId, answers }).catch(() => null);
      if (result?.ok) {
        for (const [id, answer] of Object.entries(answers)) {
          if (givenRef.current[id] === answer) unsavedRef.current.delete(id);
        }
      }
      if (stale || sendingRef.current) return;
      if (result?.ok) {
        setSaving('saved');
      } else if (result?.refusal === 'sent') {
        // Ended meanwhile: sent from another tab, or the time is over.
        onSent(attemptId);
      } else if (result?.refusal === 'not-available') {
        setSaving('failed');
        setRefusal(result.refusal);
      } else {
        setSaving('failed');
        timer = setTimeout(save, RETRY_DELAY_MS);
      }
    };
    timer = setTimeout(save, SAVE_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [saves, attemptId, onSent, unsaved]);

  // Leaving for another page within the app does not lose the last answer.
  useEffect(() => {
    const waiting = unsavedRef.current;
    return () => {
      if (waiting.size === 0 || sendingRef.current) return;
      sendOnLeave(LEAVE_PATH, JSON.stringify({ attemptId, answers: unsaved() }));
    };
  }, [attemptId, unsaved]);

  const send = useCallback(
    async (late: boolean) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setRefusal(undefined);
      const result = await sendQuizAction({ attemptId, answers: unsaved() }).catch(() => null);
      // Stays busy when sent: the result replaces the questions.
      if (result?.ok || result?.refusal === 'sent') {
        onSent(attemptId);
        return;
      }
      sendingRef.current = false;
      setSending(false);
      setSaves((count) => count + 1);
      if (late) setLateSends((count) => count + 1);
      if (result?.refusal === 'incomplete') {
        if (late) return;
        setErrors(new Set(result.items));
        focusFirstInvalid();
        return;
      }
      setRefusal(result?.refusal ?? 'unexpected');
    },
    [attemptId, onSent, focusFirstInvalid, unsaved],
  );

  // The time is over: sent at once, and again until it gets through.
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => void send(true), lateSends === 0 ? 0 : RETRY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [over, lateSends, send]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missing = unanswered(attempt.questions, answers);
    if (!over && missing.length > 0) {
      setErrors(new Set(missing));
      focusFirstInvalid();
      return;
    }
    void send(over);
  }

  const told = left === null ? null : toldMinutes(left);
  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t('attempt', { number: attempt.number })}
      </h2>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl border border-border bg-surface px-5 py-3 text-sm">
        <span>{t('intro.pass', { pass: quiz.pass })}</span>
        <span>
          {quiz.attempts === null || attempt.number > quiz.attempts
            ? t('attempt', { number: attempt.number })
            : t('attemptOf', { number: attempt.number, total: quiz.attempts })}
        </span>
        {left === null ? null : (
          <span role="timer" className="flex items-center gap-1.5 font-medium tabular-nums">
            <Timer className="size-4" aria-hidden="true" />
            {t('timeLeft', { time: countdown(left) })}
          </span>
        )}
        <span role="status" className="ml-auto text-text-secondary">
          {saving === 'idle' || saving === 'unsaved'
            ? null
            : t(saving === 'failed' ? 'saveFailed' : saving)}
        </span>
      </div>
      <p role="status" className="sr-only">
        {over ? t('timeUp') : told === null ? null : t('timeSoon', { count: told })}
      </p>
      <QuizQuestions
        questions={attempt.questions}
        answers={answers}
        errors={errors}
        onChange={change}
      />
      {over ? <Alert tone="info">{t('timeUp')}</Alert> : null}
      {refusal ? <Alert tone="error">{t(`refusals.${noticeOf(refusal)}`)}</Alert> : null}
      <div className="flex justify-end">
        <Button type="submit" aria-busy={sending || undefined}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
