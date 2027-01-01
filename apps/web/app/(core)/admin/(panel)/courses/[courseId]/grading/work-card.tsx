'use client';

import type { SubmissionSummary } from '@openeduro/assignments';
import { COMMENT_MAX_LENGTH, COMMENT_MIN_LENGTH } from '@openeduro/assignments/rules';
import {
  Badge,
  Button,
  FormField,
  Input,
  Textarea,
  useFocusFirstInvalid,
  type BadgeProps,
} from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState, type FormEvent, type RefObject } from 'react';
import {
  gradeErrors,
  gradePayload,
  gradeResult,
  workResult,
  type SubmissionView,
  type WorkGradeDraft,
  type WorkResult,
} from '../../../../../../../lib/assignment-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { useAssignmentErrorText, WorkContent, WorkText } from '../../../../../work-parts';
import { allowWorkAction, gradeWorkAction } from './actions';
import { AllowMore, DetailCard, useGradingAction } from './grading-parts';

const BADGES: Record<WorkResult, NonNullable<BadgeProps['variant']>> = {
  passed: 'success',
  returned: 'warning',
  failed: 'danger',
  waiting: 'info',
};

/** What became of the work, with its points, and whether it came late. */
export function WorkBadges({
  work,
  result,
}: {
  work: Pick<SubmissionSummary, 'score' | 'points' | 'late'>;
  result: WorkResult;
}) {
  const t = useTranslations('web.grading');
  return (
    <span className="flex flex-wrap gap-2">
      <Badge variant={BADGES[result]}>
        {t(`work.status.${result}`, { score: work.score ?? 0, points: work.points })}
      </Badge>
      {work.late ? <Badge variant="warning">{t('work.late')}</Badge> : null}
    </span>
  );
}

/**
 * The chosen work (mockup `Grading`, ADR 0056): what the student sent, then the points and the comment. The decision
 * follows from the points, so it is shown, not asked for.
 */
export function WorkCard({
  work,
  title,
  sent,
  timeZone,
  canGrade,
  titleRef,
  onGraded,
}: {
  work: SubmissionView;
  title: string;
  sent: string;
  timeZone: string;
  canGrade: boolean;
  titleRef: RefObject<HTMLHeadingElement | null>;
  /** The next work takes this one's place. */
  onGraded: () => void;
}) {
  const t = useTranslations('web.grading');
  const format = useFormatter();
  const errorText = useAssignmentErrorText();
  const ids = useId();
  const [draft, setDraft] = useState<WorkGradeDraft>({
    score: work.score === null ? '' : String(work.score),
    comment: work.comment,
  });
  const [submitted, setSubmitted] = useState(false);
  const { run, pending, notice } = useGradingAction();
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const allErrors = gradeErrors(draft, work);
  const errors = submitted ? allErrors : {};
  const result = gradeResult(draft.score, work);
  const due = work.dueOn
    ? format.dateTime(new Date(`${work.dueOn}T00:00:00Z`), {
        dateStyle: 'medium',
        timeZone: 'UTC',
      })
    : null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(allErrors).length > 0) {
      focusFirstInvalid();
      return;
    }
    const saved = await run(() => gradeWorkAction(work.id, gradePayload(draft)), t('saved'));
    if (saved && work.status === 'waiting') onGraded();
  }

  return (
    <DetailCard
      title={title}
      titleRef={titleRef}
      sent={due ? t('work.sentDue', { sent, due }) : sent}
      state={
        <WorkBadges
          work={work}
          result={workResult(work.status, work.latest ? work.attemptsLeft : 1)}
        />
      }
      notice={notice}
    >
      {canGrade && work.latest && work.mayAllow ? (
        <AllowMore
          onAllow={() => run(() => allowWorkAction(work.id), t('allowed'))}
          titleRef={titleRef}
        />
      ) : null}
      <WorkContent work={work} />
      {work.file ? <p className="text-sm text-text-secondary">{t('work.fileWarning')}</p> : null}
      {canGrade && work.latest ? (
        <form
          ref={formRef}
          noValidate
          onSubmit={save}
          className="flex flex-col gap-4 border-t border-border pt-4"
        >
          <FormField
            id={`${ids}-score`}
            label={<RequiredLabel>{t('work.score')}</RequiredLabel>}
            hint={t('work.scoreHint', { pass: work.pass })}
            error={errorText(errors.score)}
          >
            {(field) => (
              <span className="flex flex-wrap items-center gap-2">
                <Input
                  {...field}
                  required
                  inputMode="numeric"
                  className="w-20"
                  value={draft.score}
                  onChange={(event) =>
                    setDraft((value) => ({ ...value, score: event.target.value }))
                  }
                />
                <span className="text-sm text-text-secondary">
                  {t('work.scoreOf', { points: work.points })}
                </span>
                <span role="status" className="text-sm font-medium">
                  {result ? t(`work.decision.${result}`) : null}
                </span>
              </span>
            )}
          </FormField>
          <FormField
            id={`${ids}-comment`}
            label={t('comment')}
            hint={t('work.commentHint', { min: COMMENT_MIN_LENGTH })}
            error={errorText(errors.comment)}
          >
            {(field) => (
              <Textarea
                {...field}
                maxLength={COMMENT_MAX_LENGTH}
                value={draft.comment}
                onChange={(event) =>
                  setDraft((value) => ({ ...value, comment: event.target.value }))
                }
              />
            )}
          </FormField>
          <div className="flex justify-end">
            <Button type="submit" aria-busy={pending || undefined}>
              {t('save')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {work.comment ? <WorkText title={t('comment')}>{work.comment}</WorkText> : null}
          {canGrade ? <p className="text-sm text-text-secondary">{t('work.superseded')}</p> : null}
        </>
      )}
      {work.earlier.length > 0 ? (
        <section className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="font-semibold">{t('work.earlier')}</h3>
          {work.earlier.map((each) => (
            <details key={each.id} className="rounded-lg border border-border p-4">
              <summary className="cursor-pointer rounded-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                {t('work.earlierRow', {
                  number: each.number,
                  date: format.dateTime(each.sentAt, { dateStyle: 'medium', timeZone }),
                  score: each.score ?? 0,
                  points: each.points,
                })}
              </summary>
              <div className="mt-4 flex flex-col gap-4">
                <WorkContent work={each} />
                {each.comment ? <WorkText title={t('comment')}>{each.comment}</WorkText> : null}
              </div>
            </details>
          ))}
        </section>
      ) : null}
    </DetailCard>
  );
}
