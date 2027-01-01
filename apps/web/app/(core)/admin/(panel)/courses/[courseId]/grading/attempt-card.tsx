'use client';

import type { AttemptDetail, AttemptSummary } from '@openeduro/quizzes';
import { COMMENT_MAX_LENGTH, MARKS, isAnswered } from '@openeduro/quizzes/rules';
import {
  Badge,
  Button,
  FormField,
  RadioCards,
  Textarea,
  useFocusFirstInvalid,
  type BadgeProps,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type RefObject } from 'react';
import {
  gradesPayload,
  markOf,
  ungraded,
  type GradeDraft,
} from '../../../../../../../lib/quiz-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { QuizAnswers } from '../../../../../quiz-parts';
import { allowAttemptAction, gradeAttemptAction } from './actions';
import { AllowMore, DetailCard, useGradingAction } from './grading-parts';

const BADGES: Record<AttemptSummary['status'], NonNullable<BadgeProps['variant']>> = {
  passed: 'success',
  failed: 'warning',
  waiting: 'info',
};

export function AttemptBadge({ attempt }: { attempt: AttemptSummary }) {
  const t = useTranslations('web.grading.status');
  return (
    <Badge variant={BADGES[attempt.status]}>
      {t(attempt.status, { percent: attempt.percent })}
    </Badge>
  );
}

/** The chosen attempt: every answer, with a grade and a comment for the open ones. */
export function AttemptCard({
  attempt,
  title,
  sent,
  canGrade,
  titleRef,
  onGraded,
}: {
  attempt: AttemptDetail;
  title: string;
  sent: string;
  canGrade: boolean;
  titleRef: RefObject<HTMLHeadingElement | null>;
  /** The next attempt takes this one's place. */
  onGraded: () => void;
}) {
  const t = useTranslations('web.grading');
  const ids = useId();
  const [drafts, setDrafts] = useState<Record<string, GradeDraft>>(() =>
    Object.fromEntries(
      attempt.questions
        .filter((each) => each.type === 'open' && isAnswered(each, each.given ?? undefined))
        .map(({ id, grade }) => [id, { mark: grade?.mark ?? '', comment: grade?.comment ?? '' }]),
    ),
  );
  const [submitted, setSubmitted] = useState(false);
  const { run, pending, notice } = useGradingAction();
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const missing = submitted ? ungraded(drafts) : [];
  const gradable = canGrade && Object.keys(drafts).length > 0;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (ungraded(drafts).length > 0) {
      focusFirstInvalid();
      return;
    }
    const saved = await run(
      () => gradeAttemptAction(attempt.id, gradesPayload(drafts)),
      t('saved'),
    );
    if (saved && attempt.status === 'waiting') onGraded();
  }

  const change = (id: string, next: Partial<GradeDraft>) =>
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] ?? { mark: '', comment: '' }), ...next },
    }));

  return (
    <DetailCard
      title={title}
      titleRef={titleRef}
      sent={sent}
      state={
        <>
          <AttemptBadge attempt={attempt} />
          <span>{t('resultNow', { percent: attempt.percent, pass: attempt.pass })}</span>
        </>
      }
      notice={notice}
    >
      {canGrade && attempt.mayAllow ? (
        <AllowMore
          onAllow={() => run(() => allowAttemptAction(attempt.id), t('allowed'))}
          titleRef={titleRef}
        />
      ) : null}
      <form ref={formRef} noValidate onSubmit={save} className="flex flex-col gap-4">
        <QuizAnswers
          questions={attempt.questions}
          waiting={attempt.status === 'waiting'}
          own={false}
          controls={
            gradable
              ? ({ id }) => {
                  const draft = drafts[id];
                  if (!draft) return null;
                  const wrong = missing.includes(id);
                  return (
                    <div className="flex flex-col gap-4 border-t border-border pt-4">
                      <div className="flex flex-col gap-2">
                        <span id={`${ids}-${id}-mark`} className="text-sm font-medium">
                          <RequiredLabel>{t('mark')}</RequiredLabel>
                        </span>
                        <RadioCards
                          aria-labelledby={`${ids}-${id}-mark`}
                          aria-invalid={wrong || undefined}
                          aria-describedby={wrong ? `${ids}-${id}-error` : undefined}
                          value={draft.mark}
                          onValueChange={(mark) => change(id, { mark: markOf(mark) })}
                          options={MARKS.map((mark) => ({
                            value: mark,
                            title: t(`marks.${mark}`),
                          }))}
                          className="sm:grid-cols-3"
                        />
                        {wrong ? (
                          <p id={`${ids}-${id}-error`} className="text-sm text-danger-foreground">
                            {t('markRequired')}
                          </p>
                        ) : null}
                      </div>
                      <FormField
                        id={`${ids}-${id}-comment`}
                        label={t('comment')}
                        hint={t('commentHint')}
                      >
                        {(field) => (
                          <Textarea
                            {...field}
                            maxLength={COMMENT_MAX_LENGTH}
                            value={draft.comment}
                            onChange={(event) => change(id, { comment: event.target.value })}
                          />
                        )}
                      </FormField>
                    </div>
                  );
                }
              : undefined
          }
        />
        {gradable ? (
          <div className="flex justify-end">
            <Button type="submit" aria-busy={pending || undefined}>
              {t('save')}
            </Button>
          </div>
        ) : null}
      </form>
    </DetailCard>
  );
}
