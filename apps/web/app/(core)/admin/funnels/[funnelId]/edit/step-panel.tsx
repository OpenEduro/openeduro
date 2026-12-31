'use client';

import type { FunnelChoices } from '@openeduro/app';
import {
  COUPON_SCOPES,
  INACTIVE_DAYS_MAX,
  WAIT_DAYS_MAX,
  type AwaitedRule,
  type FunnelProblemCode,
  type FunnelRule,
  type FunnelStep,
  type StepOf,
} from '@openeduro/funnels/rules';
import { COUPON_FIELDS } from '@openeduro/mailing/rules';
import { Button, FormField, Select } from '@openeduro/ui';
import { ExternalLink, Move, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode, type RefObject } from 'react';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { funnelItemValue, offerOf, offerValue } from '../../../../../../lib/funnel-forms';
import { AlertForm, DateForm, MoveForm, NoticeForm } from './new-step-forms';
import {
  CheckboxField,
  ItemField,
  ItemOptions,
  MailingNotice,
  NumberField,
  PriceFields,
  TagField,
  TimeFields,
  useErrorOf,
  type Change,
  type FormProps,
} from './panel-fields';
import type { StepText } from './step-text';

/**
 * The settings of what is selected on the canvas (mockup Funnel): a column beside it, or its lower half on a phone.
 * Every change is kept at once; there is nothing to submit.
 */
export function StepPanel({
  text,
  heading,
  onClose,
  onMove,
  onDelete,
  children,
}: {
  text: StepText;
  heading: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  /** Absent for the entry, which stays where it is. */
  onMove?: () => void;
  onDelete?: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('web.funnels.editor');
  return (
    <section
      aria-labelledby="funnel-panel-title"
      className="flex max-h-[55%] shrink-0 flex-col border-t border-border bg-surface lg:max-h-none lg:w-96 lg:border-t-0 lg:border-l"
    >
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-3">
        <div className="flex min-w-0 flex-col">
          <span className="text-xs font-medium text-text-secondary">{text.type}</span>
          <h2
            id="funnel-panel-title"
            ref={heading}
            tabIndex={-1}
            className="font-semibold break-words outline-none"
          >
            {text.title}
          </h2>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('closePanel')} onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">{children}</div>
      {onDelete ? (
        <div className="flex justify-between gap-2 border-t border-border px-5 py-3">
          <Button variant="outline" size="sm" onClick={onMove}>
            <Move aria-hidden="true" />
            {t('move.open')}
          </Button>
          <Button variant="outline" size="sm" onClick={onDelete}>
            <Trash2 aria-hidden="true" />
            {t('remove.open')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** An offer: a page that gives or sells something, or the course or product itself. */
function PageForm({ value, problems, choices, onChange }: FormProps<StepOf<'page'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const current = offerValue(value);
  const pages = choices.pages.filter(({ offers }) => offers);
  const page = pages.find((each) => each.id === value.pageId);
  const known = page ?? choices.items.find((item) => funnelItemValue(item) === current);
  return (
    <>
      <FormField
        id={id}
        label={<RequiredLabel>{t('fields.page')}</RequiredLabel>}
        hint={t('fields.pageHint')}
        {...errorOf('page-missing', 'page-unavailable', 'item-gone')}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={current}
            onChange={(event) => onChange({ ...value, ...offerOf(event.target.value) })}
          >
            <option value="">{t('choose')}</option>
            {current && !known ? <option value={current}>{t('gone')}</option> : null}
            {pages.length > 0 ? (
              <optgroup label={t('groups.page')}>
                {pages.map((each) => (
                  <option key={each.id} value={offerValue({ pageId: each.id, item: null })}>
                    {each.published ? each.name : t('fields.pageDraft', { name: each.name })}
                  </option>
                ))}
              </optgroup>
            ) : null}
            <ItemOptions items={choices.items} />
          </Select>
        )}
      </FormField>
      {page ? (
        <a
          href={`/admin/pages/${page.id}/preview`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 self-start rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('openPage')}
          <ExternalLink aria-hidden="true" className="size-4" />
        </a>
      ) : null}
      <NumberField
        label={t('fields.timeout')}
        hint={t('fields.timeoutHint')}
        value={value.timeoutDays}
        max={WAIT_DAYS_MAX}
        onChange={(timeoutDays) => onChange({ ...value, timeoutDays }, 'timeout')}
        {...errorOf('timeout-missing')}
      />
    </>
  );
}

function ActionForm({ value, problems, choices, onChange }: FormProps<StepOf<'action'>>) {
  const t = useTranslations('web.funnels.editor');
  const errorOf = useErrorOf(problems);
  return (
    <>
      {choices.mailing ? null : <MailingNotice />}
      <TagField
        value={value.action?.tag ?? ''}
        hint={t('fields.tagHint')}
        onChange={(tag) =>
          onChange({ ...value, action: tag ? { kind: 'add-tag', tag } : null }, 'tag')
        }
        {...errorOf('action-missing', 'mailing-missing')}
      />
    </>
  );
}

function UntagForm({ value, problems, choices, onChange }: FormProps<StepOf<'untag'>>) {
  const t = useTranslations('web.funnels.editor');
  const errorOf = useErrorOf(problems);
  return (
    <>
      {choices.mailing ? null : <MailingNotice />}
      <TagField
        value={value.tag ?? ''}
        hint={t('fields.untagHint')}
        onChange={(tag) => onChange({ ...value, tag }, 'tag')}
        {...errorOf('action-missing', 'mailing-missing')}
      />
    </>
  );
}

function AccessForm({ value, problems, choices, onChange }: FormProps<StepOf<'access'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { item, forGood } = value;
  return (
    <>
      <ItemField
        label={t('fields.item')}
        hint={t('fields.accessHint')}
        empty={t('choose')}
        required
        value={item}
        choices={choices}
        // A product opens for good only.
        onChange={(next) =>
          onChange({ ...value, item: next, forGood: forGood || next?.kind === 'product' })
        }
        {...errorOf('access-missing', 'item-gone')}
      />
      {item?.kind === 'product' ? (
        <p className="text-sm text-text-secondary">{t('fields.productForGood')}</p>
      ) : (
        <FormField id={id} label={t('fields.accessLength')}>
          {(field) => (
            <Select
              {...field}
              value={forGood ? 'forGood' : 'days'}
              onChange={(event) =>
                onChange({ ...value, forGood: event.target.value === 'forGood' })
              }
            >
              <option value="days">{t('fields.accessDays')}</option>
              <option value="forGood">{t('fields.accessForGood')}</option>
            </Select>
          )}
        </FormField>
      )}
      {forGood ? null : (
        <NumberField
          label={t('fields.days')}
          hint={t('fields.trialHint')}
          value={value.days}
          max={WAIT_DAYS_MAX}
          onChange={(days) => onChange({ ...value, days }, 'days')}
          {...errorOf('days-missing')}
        />
      )}
    </>
  );
}

function CouponForm({ value, problems, choices, onChange }: FormProps<StepOf<'coupon'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  return (
    <>
      <p className="text-sm text-text-secondary">{t('fields.couponHint', COUPON_FIELDS)}</p>
      <FormField id={`${id}-discount`} label={t('fields.discount')}>
        {(field) => (
          <Select
            {...field}
            value={value.discount}
            onChange={(event) => {
              const discount = event.target.value === 'amount' ? 'amount' : 'percent';
              onChange({ ...value, discount, value: null, currency: choices.currency });
            }}
          >
            <option value="percent">{t('discounts.percent')}</option>
            <option value="amount">{t('discounts.amount')}</option>
          </Select>
        )}
      </FormField>
      {value.discount === 'percent' ? (
        <NumberField
          key="percent"
          label={t('fields.percent')}
          value={value.value}
          max={100}
          onChange={(percent) => onChange({ ...value, value: percent }, 'value')}
          {...errorOf('discount-missing')}
        />
      ) : (
        <PriceFields
          label={t('fields.amount')}
          amount={value.value}
          currency={value.currency}
          onChange={({ amount, currency }, key) =>
            onChange({ ...value, value: amount, currency }, key)
          }
          {...errorOf('discount-missing')}
        />
      )}
      <FormField id={`${id}-scope`} label={t('fields.scope')}>
        {(field) => (
          <Select
            {...field}
            value={value.appliesTo}
            onChange={(event) => {
              const appliesTo =
                COUPON_SCOPES.find((scope) => scope === event.target.value) ?? value.appliesTo;
              onChange({ ...value, appliesTo, item: null });
            }}
          >
            {COUPON_SCOPES.map((scope) => (
              <option key={scope} value={scope}>
                {t(`scopes.${scope}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {value.appliesTo === 'items' ? (
        <ItemField
          label={t('fields.item')}
          empty={t('choose')}
          required
          value={value.item}
          choices={choices}
          onChange={(item) => onChange({ ...value, item })}
          {...errorOf('coupon-item-missing', 'item-gone')}
        />
      ) : null}
      <TimeFields
        label={t('fields.validFor')}
        amount={value.validFor}
        unit={value.unit}
        onChange={({ amount, unit }, key) => onChange({ ...value, validFor: amount, unit }, key)}
        {...errorOf('validity-missing')}
      />
    </>
  );
}

function WaitForm({ value, problems, onChange }: FormProps<StepOf<'wait'>>) {
  const t = useTranslations('web.funnels.editor');
  const errorOf = useErrorOf(problems);
  return (
    <>
      <TimeFields
        label={t('fields.wait')}
        amount={value.amount}
        unit={value.unit}
        onChange={(time, key) => onChange({ ...value, ...time }, key)}
        {...errorOf('wait-missing')}
      />
      <CheckboxField
        label={t('fields.workdays')}
        hint={t('fields.workdaysHint')}
        checked={value.workdays}
        onChange={(workdays) => onChange({ ...value, workdays })}
      />
    </>
  );
}

/** What of a course the person learned: so much of it, or one of its lessons. */
function LearningFields({
  rule,
  problems,
  choices,
  onChange,
}: {
  rule: Extract<FunnelRule, { kind: 'course-progress' | 'lesson-done' }>;
  problems: readonly FunnelProblemCode[];
  choices: FunnelChoices;
  onChange: Change<FunnelRule | null>;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { courseId } = rule;
  // Of a rule not filled in, the error stands at what is missing.
  const missing = (empty: boolean) => (empty ? errorOf('condition-missing') : {});
  const courses = choices.items.filter(({ kind }) => kind === 'course');
  const lessons = choices.lessons.filter((lesson) => lesson.courseId === courseId);
  return (
    <>
      <ItemField
        label={t('fields.course')}
        empty={t('choose')}
        required
        value={courseId ? { kind: 'course', id: courseId } : null}
        choices={{ ...choices, items: courses }}
        onChange={(course) =>
          onChange(
            rule.kind === 'lesson-done'
              ? { ...rule, courseId: course?.id ?? null, lessonId: null }
              : { ...rule, courseId: course?.id ?? null },
          )
        }
        {...missing(!courseId)}
        {...errorOf('item-gone')}
      />
      {rule.kind === 'course-progress' ? (
        <NumberField
          label={t('fields.progress')}
          hint={t('fields.progressHint')}
          value={rule.percent}
          max={100}
          onChange={(percent) => onChange({ ...rule, percent }, 'percent')}
          {...missing(!rule.percent)}
        />
      ) : courseId ? (
        <FormField
          id={id}
          label={<RequiredLabel>{t('fields.lesson')}</RequiredLabel>}
          {...missing(!rule.lessonId)}
          {...errorOf('lesson-gone')}
        >
          {(field) => (
            <Select
              {...field}
              required
              value={rule.lessonId ?? ''}
              onChange={(event) => onChange({ ...rule, lessonId: event.target.value || null })}
            >
              <option value="">{t('choose')}</option>
              {rule.lessonId && !lessons.some((lesson) => lesson.id === rule.lessonId) ? (
                <option value={rule.lessonId}>{t('gone')}</option>
              ) : null}
              {lessons.map((lesson) => (
                <option key={lesson.id} value={lesson.id}>
                  {lesson.title}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
    </>
  );
}

type RuleKind = FunnelRule['kind'];
/** What can be waited for: the platform learns of it, or knows the day. */
const AWAITED_KINDS = ['has-item', 'course-progress', 'lesson-done', 'inactive'] as const;
const RULE_KINDS = [...AWAITED_KINDS, 'spent', 'marketing-consent', 'has-tag'] as const;
/** What a new "not seen for" asks about. */
const INACTIVE_DAYS = 14;

/** What a kind starts with; one whose item or tag is not chosen is not a rule yet. */
function emptyRule(kind: RuleKind | '', { currency }: FunnelChoices): FunnelRule | null {
  if (kind === 'marketing-consent') return { kind };
  if (kind === 'course-progress') return { kind, courseId: null, percent: 100 };
  if (kind === 'lesson-done') return { kind, courseId: null, lessonId: null };
  if (kind === 'inactive') return { kind, days: INACTIVE_DAYS };
  if (kind === 'spent') return { kind, amount: null, currency };
  return null;
}

function RuleFields({
  label,
  kinds,
  rule,
  problems,
  choices,
  onChange,
}: {
  label: string;
  kinds: readonly RuleKind[];
  rule: FunnelRule | null;
  problems: readonly FunnelProblemCode[];
  choices: FunnelChoices;
  onChange: Change<FunnelRule | null>;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  // While the draft holds no rule, the form remembers the kind.
  const [kind, setKind] = useState<RuleKind | ''>(rule?.kind ?? '');
  const missing = errorOf('condition-missing', 'item-gone');
  return (
    <>
      <FormField
        id={id}
        label={<RequiredLabel>{label}</RequiredLabel>}
        {...(kind === '' ? missing : {})}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={kind}
            onChange={(event) => {
              const next = kinds.find((each) => each === event.target.value) ?? '';
              setKind(next);
              onChange(emptyRule(next, choices));
            }}
          >
            <option value="">{t('choose')}</option>
            {kinds.map((each) => (
              <option key={each} value={each}>
                {t(`rules.${each}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {kind === 'has-item' ? (
        <ItemField
          label={t('fields.item')}
          empty={t('choose')}
          required
          value={rule?.kind === 'has-item' ? rule.item : null}
          choices={choices}
          onChange={(item) => onChange(item && { kind, item })}
          {...missing}
        />
      ) : null}
      {rule?.kind === 'course-progress' || rule?.kind === 'lesson-done' ? (
        <LearningFields
          key={rule.kind}
          rule={rule}
          problems={problems}
          choices={choices}
          onChange={onChange}
        />
      ) : null}
      {rule?.kind === 'inactive' ? (
        <NumberField
          label={t('fields.inactive')}
          hint={t('fields.inactiveHint')}
          value={rule.days}
          max={INACTIVE_DAYS_MAX}
          onChange={(days) => onChange({ ...rule, days }, 'days')}
          {...missing}
        />
      ) : null}
      {rule?.kind === 'spent' ? (
        <div className="flex flex-col gap-1.5">
          <PriceFields
            label={t('fields.spent')}
            amount={rule.amount}
            currency={rule.currency}
            onChange={(price, key) => onChange({ ...rule, ...price }, key)}
            {...missing}
          />
          <p className="text-sm text-text-secondary">{t('fields.spentHint')}</p>
        </div>
      ) : null}
      {kind === 'has-tag' ? (
        <>
          {choices.mailing ? null : <MailingNotice />}
          <TagField
            value={rule?.kind === 'has-tag' ? rule.tag : ''}
            hint={t('fields.ruleTagHint')}
            onChange={(tag) => onChange(tag ? { kind, tag } : null, 'tag')}
            {...errorOf('condition-missing', 'mailing-missing')}
          />
        </>
      ) : null}
    </>
  );
}

function ConditionForm({ value, onChange, ...props }: FormProps<StepOf<'condition'>>) {
  const t = useTranslations('web.funnels.editor');
  return (
    <RuleFields
      {...props}
      label={t('fields.rule')}
      kinds={RULE_KINDS}
      rule={value.rule}
      onChange={(rule, key) => onChange({ ...value, rule }, key)}
    />
  );
}

const isAwaited = (rule: FunnelRule): rule is AwaitedRule =>
  AWAITED_KINDS.some((kind) => kind === rule.kind);

function UntilForm({ value, onChange, ...props }: FormProps<StepOf<'until'>>) {
  const t = useTranslations('web.funnels.editor');
  const errorOf = useErrorOf(props.problems);
  return (
    <>
      <RuleFields
        {...props}
        label={t('fields.awaited')}
        kinds={AWAITED_KINDS}
        rule={value.rule}
        onChange={(rule, key) =>
          onChange({ ...value, rule: rule && isAwaited(rule) ? rule : null }, key)
        }
      />
      <NumberField
        label={t('fields.timeout')}
        hint={t('fields.untilHint')}
        value={value.timeoutDays}
        max={WAIT_DAYS_MAX}
        onChange={(timeoutDays) => onChange({ ...value, timeoutDays }, 'timeout')}
        {...errorOf('timeout-missing')}
      />
    </>
  );
}

function GotoForm({
  value,
  problems,
  onChange,
  targets,
}: FormProps<StepOf<'goto'>> & { targets: readonly { id: string; label: string }[] }) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  return (
    <FormField
      id={id}
      label={<RequiredLabel>{t('fields.target')}</RequiredLabel>}
      hint={t('fields.targetHint')}
      {...errorOf('target-missing', 'endless-loop')}
    >
      {(field) => (
        <Select
          {...field}
          required
          value={value.target ?? ''}
          onChange={(event) => onChange({ ...value, target: event.target.value || null })}
        >
          <option value="">{t('choose')}</option>
          {targets.map((target) => (
            <option key={target.id} value={target.id}>
              {target.label}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

export function StepForm({
  value,
  targets,
  ...props
}: FormProps<FunnelStep> & {
  /** Where a jump can lead. */
  targets: readonly { id: string; label: string }[];
}) {
  switch (value.type) {
    case 'page':
      return <PageForm value={value} {...props} />;
    case 'action':
      return <ActionForm value={value} {...props} />;
    case 'untag':
      return <UntagForm value={value} {...props} />;
    case 'access':
      return <AccessForm value={value} {...props} />;
    case 'coupon':
      return <CouponForm value={value} {...props} />;
    case 'wait':
      return <WaitForm value={value} {...props} />;
    case 'condition':
      return <ConditionForm value={value} {...props} />;
    case 'until':
      return <UntilForm value={value} {...props} />;
    case 'date':
      return <DateForm value={value} {...props} />;
    case 'alert':
      return <AlertForm value={value} {...props} />;
    case 'notice':
      return <NoticeForm value={value} {...props} />;
    case 'move':
      return <MoveForm value={value} {...props} />;
    case 'goto':
      return <GotoForm value={value} targets={targets} {...props} />;
  }
}
