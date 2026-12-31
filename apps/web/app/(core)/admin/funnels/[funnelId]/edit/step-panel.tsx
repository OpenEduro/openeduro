'use client';

import type { FunnelChoices } from '@openeduro/app';
import {
  tagOf,
  TAG_MAX_LENGTH,
  WAIT_DAYS_MAX,
  type FunnelDefinition,
  type FunnelItem,
  type FunnelProblemCode,
  type FunnelRule,
  type FunnelStep,
} from '@openeduro/funnels/rules';
import { Alert, Button, Checkbox, FormField, Input, Link, Select } from '@openeduro/ui';
import { ExternalLink, Move, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode, type RefObject } from 'react';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import {
  funnelItemOf,
  funnelItemValue,
  waitMax,
  wholeNumber,
} from '../../../../../../lib/funnel-forms';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';
import type { StepText } from './step-text';

type StepOf<T extends FunnelStep['type']> = Extract<FunnelStep, { type: T }>;
/** `key` joins changes of one field, so that typing is undone at once. */
type Change<S> = (value: S, key?: string) => void;

interface FormProps<S> {
  value: S;
  problems: readonly FunnelProblemCode[];
  choices: FunnelChoices;
  onChange: Change<S>;
}

/** The first of the problems a field answers for, as its error text. */
function useErrorOf(problems: readonly FunnelProblemCode[]) {
  const t = useTranslations('web.funnels.editor.problems');
  return (...codes: FunnelProblemCode[]): { error?: string } => {
    const code = codes.find((each) => problems.includes(each));
    return code ? { error: t(code) } : {};
  };
}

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

function CheckboxField({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(value) => onChange(value === true)}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {hint ? (
          <span id={`${id}-hint`} className="text-sm text-text-secondary">
            {hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A course or product; one that is gone since stays shown until another is chosen. */
function ItemField({
  label,
  hint,
  empty,
  required = false,
  value,
  choices,
  error,
  onChange,
}: {
  label: string;
  hint?: string;
  empty: string;
  required?: boolean;
  value: FunnelItem | null;
  choices: FunnelChoices;
  error?: string;
  onChange: (item: FunnelItem | null) => void;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const current = funnelItemValue(value);
  const known = choices.items.some((item) => funnelItemValue(item) === current);
  return (
    <FormField
      id={id}
      label={required ? <RequiredLabel>{label}</RequiredLabel> : label}
      hint={hint}
      {...(error ? { error } : {})}
    >
      {(field) => (
        <Select
          {...field}
          required={required}
          value={current}
          onChange={(event) => onChange(funnelItemOf(event.target.value))}
        >
          <option value="">{empty}</option>
          {current && !known ? <option value={current}>{t('gone')}</option> : null}
          {choices.items.map((item) => (
            <option key={item.id} value={funnelItemValue(item)}>
              {item.title}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

/** A whole number. What is out of range stays in the field with its error, and the draft holds "not filled in". */
function NumberField({
  label,
  value,
  max,
  error,
  onChange,
}: {
  label: string;
  value: number | null;
  max: number;
  error?: string;
  onChange: (value: number | null) => void;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const [text, setText] = useState(value === null ? '' : String(value));
  const wrong = text.trim() !== '' && wholeNumber(text, max) === null;
  const shown = wrong ? t('range', { max }) : error;
  return (
    <FormField
      id={id}
      label={<RequiredLabel>{label}</RequiredLabel>}
      {...(shown ? { error: shown } : {})}
    >
      {(field) => (
        <Input
          {...field}
          required
          inputMode="numeric"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(wholeNumber(event.target.value, max));
          }}
        />
      )}
    </FormField>
  );
}

function TagField({
  value,
  error,
  hint,
  onChange,
}: {
  value: string;
  error?: string;
  hint?: string;
  onChange: (tag: string | null) => void;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  // The draft holds a tag the mailing services take, or none; the field keeps what is typed, with its error.
  const [text, setText] = useState(value);
  const shown = text.trim() !== '' && tagOf(text) === null ? t('tagFormat') : error;
  return (
    <FormField
      id={id}
      label={<RequiredLabel>{t('fields.tag')}</RequiredLabel>}
      hint={hint}
      {...(shown ? { error: shown } : {})}
    >
      {(field) => (
        <Input
          {...field}
          required
          autoComplete="off"
          maxLength={TAG_MAX_LENGTH}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(tagOf(event.target.value));
          }}
        />
      )}
    </FormField>
  );
}

function MailingNotice() {
  const t = useTranslations('web.funnels.editor');
  return (
    <Alert tone="info">
      {t('mailing.missing')}{' '}
      <Link href={INTEGRATIONS_SETTINGS_PATH} target="_blank" className="font-medium underline">
        {t('mailing.connect')}
      </Link>
    </Alert>
  );
}

export function EntryForm({
  value,
  problems,
  choices,
  onChange,
}: FormProps<Pick<FunnelDefinition, 'entry' | 'goal'>>) {
  const t = useTranslations('web.funnels.editor');
  const errorOf = useErrorOf(problems);
  const { entry, goal } = value;
  const noSteps = errorOf('no-steps').error;
  return (
    <>
      {noSteps ? <Alert tone="error">{noSteps}</Alert> : null}
      <ItemField
        label={t('fields.entry')}
        hint={t('fields.entryHint')}
        empty={t('choose')}
        required
        value={entry.item}
        choices={choices}
        onChange={(item) => onChange({ goal, entry: { ...entry, item } })}
        {...errorOf('entry-missing', 'entry-gone')}
      />
      <CheckboxField
        label={t('fields.includeAdded')}
        hint={t('fields.includeAddedHint')}
        checked={entry.includeAdded}
        onChange={(includeAdded) => onChange({ goal, entry: { ...entry, includeAdded } })}
      />
      <ItemField
        label={t('fields.goal')}
        hint={t('fields.goalHint')}
        empty={t('noGoal')}
        value={goal}
        choices={choices}
        onChange={(item) => onChange({ entry, goal: item })}
        {...errorOf('goal-is-entry', 'goal-gone')}
      />
    </>
  );
}

function PageForm({ value, problems, choices, onChange }: FormProps<StepOf<'page'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { pageId } = value;
  const page = choices.pages.find((each) => each.id === pageId);
  return (
    <>
      <FormField
        id={id}
        label={<RequiredLabel>{t('fields.page')}</RequiredLabel>}
        hint={t(choices.pages.length > 0 ? 'fields.pageHint' : 'fields.noPages')}
        {...errorOf('page-missing', 'page-unavailable')}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={pageId ?? ''}
            onChange={(event) => onChange({ ...value, pageId: event.target.value || null })}
          >
            <option value="">{t('choose')}</option>
            {pageId && !page ? <option value={pageId}>{t('gone')}</option> : null}
            {choices.pages.map(({ id: option, name, published }) => (
              <option key={option} value={option}>
                {published ? name : t('fields.pageDraft', { name })}
              </option>
            ))}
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
        value={value.timeoutDays}
        max={WAIT_DAYS_MAX}
        onChange={(timeoutDays) => onChange({ ...value, timeoutDays }, 'timeout')}
        {...errorOf('timeout-missing')}
      />
      <p className="text-sm text-text-secondary">{t('fields.timeoutHint')}</p>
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

function WaitForm({ value, problems, onChange }: FormProps<StepOf<'wait'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const max = waitMax(value.unit);
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          // Another unit has another limit: the field starts again from the draft.
          key={value.unit}
          label={t('fields.wait')}
          value={value.amount}
          max={max}
          onChange={(amount) => onChange({ ...value, amount }, 'amount')}
          {...errorOf('wait-missing')}
        />
        <FormField id={id} label={t('fields.unit')}>
          {(field) => (
            <Select
              {...field}
              value={value.unit}
              onChange={(event) => {
                const unit = event.target.value === 'hours' ? 'hours' : 'days';
                const amount = (value.amount ?? 0) > waitMax(unit) ? null : value.amount;
                onChange({ ...value, unit, amount });
              }}
            >
              <option value="hours">{t('units.hours')}</option>
              <option value="days">{t('units.days')}</option>
            </Select>
          )}
        </FormField>
      </div>
      <CheckboxField
        label={t('fields.workdays')}
        hint={t('fields.workdaysHint')}
        checked={value.workdays}
        onChange={(workdays) => onChange({ ...value, workdays })}
      />
    </>
  );
}

const RULE_KINDS = ['has-item', 'marketing-consent', 'has-tag'] as const;
type RuleKind = FunnelRule['kind'];

function ConditionForm({ value, problems, choices, onChange }: FormProps<StepOf<'condition'>>) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const errorOf = useErrorOf(problems);
  const { rule } = value;
  // A chosen kind without its item or tag is not a rule yet: the draft holds none, the form remembers the kind.
  const [kind, setKind] = useState<RuleKind | ''>(rule?.kind ?? '');
  const set = (next: FunnelRule | null, key?: string) => onChange({ ...value, rule: next }, key);

  function choose(next: RuleKind | '') {
    setKind(next);
    set(next === 'marketing-consent' ? { kind: next } : null);
  }
  const missing = errorOf('condition-missing', 'item-gone');
  return (
    <>
      <FormField
        id={id}
        label={<RequiredLabel>{t('fields.rule')}</RequiredLabel>}
        {...(kind === '' ? missing : {})}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={kind}
            onChange={(event) =>
              choose(RULE_KINDS.find((each) => each === event.target.value) ?? '')
            }
          >
            <option value="">{t('choose')}</option>
            {RULE_KINDS.map((each) => (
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
          onChange={(item) => set(item && { kind, item })}
          {...missing}
        />
      ) : null}
      {kind === 'has-tag' ? (
        <>
          {choices.mailing ? null : <MailingNotice />}
          <TagField
            value={rule?.kind === 'has-tag' ? rule.tag : ''}
            hint={t('fields.ruleTagHint')}
            onChange={(tag) => set(tag ? { kind, tag } : null, 'tag')}
            {...errorOf('condition-missing', 'mailing-missing')}
          />
        </>
      ) : null}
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
    case 'wait':
      return <WaitForm value={value} {...props} />;
    case 'condition':
      return <ConditionForm value={value} {...props} />;
    case 'goto':
      return <GotoForm value={value} targets={targets} {...props} />;
  }
}
