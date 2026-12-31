'use client';

import type { FunnelChoices } from '@openeduro/app';
import {
  COUPON_CURRENCIES,
  tagOf,
  TAG_MAX_LENGTH,
  type FunnelItem,
  type FunnelProblemCode,
} from '@openeduro/funnels/rules';
import { Alert, Checkbox, FormField, Input, Link, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import {
  couponAmount,
  funnelItemOf,
  funnelItemValue,
  waitMax,
  wholeNumber,
} from '../../../../../../lib/funnel-forms';
import { moneyText } from '../../../../../../lib/price-forms';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';

// The fields the forms of the funnel editor's panel share.

/** `key` joins changes of one field, so that typing is undone at once. */
export type Change<S> = (value: S, key?: string) => void;

export interface FormProps<S> {
  value: S;
  problems: readonly FunnelProblemCode[];
  choices: FunnelChoices;
  onChange: Change<S>;
}

/** The first of the problems a field answers for, as its error text. */
export function useErrorOf(problems: readonly FunnelProblemCode[]) {
  const t = useTranslations('web.funnels.editor.problems');
  return (...codes: FunnelProblemCode[]): { error?: string } => {
    const code = codes.find((each) => problems.includes(each));
    return code ? { error: t(code) } : {};
  };
}

export function CheckboxField({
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

/** Courses and products as a select's groups. */
export function ItemOptions({ items }: { items: FunnelChoices['items'] }) {
  const t = useTranslations('web.funnels.editor.groups');
  return (['course', 'product'] as const).map((kind) => {
    const own = items.filter((item) => item.kind === kind);
    return own.length > 0 ? (
      <optgroup key={kind} label={t(kind)}>
        {own.map((item) => (
          <option key={item.id} value={funnelItemValue(item)}>
            {item.title}
          </option>
        ))}
      </optgroup>
    ) : null;
  });
}

/** A course or product; one that is gone since stays shown until another is chosen. */
export function ItemField({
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
          <ItemOptions items={choices.items} />
        </Select>
      )}
    </FormField>
  );
}

/** A whole number. What is out of range stays in the field with its error, and the draft holds "not filled in". */
export function NumberField({
  label,
  hint,
  value,
  max,
  error,
  onChange,
}: {
  label: string;
  hint?: string;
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
      hint={hint}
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

export function TagField({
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

export function MailingNotice() {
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

/** An amount of money, kept in minor units; what is no amount stays in the field with its error. */
export function MoneyField({
  label,
  value,
  error,
  onChange,
}: {
  label: string;
  value: number | null;
  error?: string;
  onChange: (value: number | null) => void;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  const [text, setText] = useState(value === null ? '' : moneyText(value));
  const shown = text.trim() !== '' && couponAmount(text) === null ? t('money') : error;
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
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(couponAmount(event.target.value));
          }}
        />
      )}
    </FormField>
  );
}

/** An amount of money with its currency. */
export function PriceFields({
  label,
  amount,
  currency,
  error,
  onChange,
}: {
  label: string;
  amount: number | null;
  currency: (typeof COUPON_CURRENCIES)[number];
  error?: string;
  onChange: Change<{ amount: number | null; currency: (typeof COUPON_CURRENCIES)[number] }>;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  return (
    <div className="grid grid-cols-2 gap-3">
      <MoneyField
        label={label}
        value={amount}
        onChange={(next) => onChange({ amount: next, currency }, 'amount')}
        {...(error ? { error } : {})}
      />
      <FormField id={id} label={t('fields.currency')}>
        {(field) => (
          <Select
            {...field}
            value={currency}
            onChange={(event) =>
              onChange({
                amount,
                currency: COUPON_CURRENCIES.find((code) => code === event.target.value) ?? currency,
              })
            }
          >
            {COUPON_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </Select>
        )}
      </FormField>
    </div>
  );
}

/** A number of hours or days. */
export function TimeFields({
  label,
  amount,
  unit,
  error,
  onChange,
}: {
  label: string;
  amount: number | null;
  unit: 'hours' | 'days';
  error?: string;
  onChange: Change<{ amount: number | null; unit: 'hours' | 'days' }>;
}) {
  const t = useTranslations('web.funnels.editor');
  const id = useId();
  return (
    <div className="grid grid-cols-2 gap-3">
      <NumberField
        // Another unit has another limit: the field starts again from the draft.
        key={unit}
        label={label}
        value={amount}
        max={waitMax(unit)}
        onChange={(next) => onChange({ amount: next, unit }, 'amount')}
        {...(error ? { error } : {})}
      />
      <FormField id={id} label={t('fields.unit')}>
        {(field) => (
          <Select
            {...field}
            value={unit}
            onChange={(event) => {
              const next = event.target.value === 'hours' ? 'hours' : 'days';
              onChange({ unit: next, amount: (amount ?? 0) > waitMax(next) ? null : amount });
            }}
          >
            <option value="hours">{t('units.hours')}</option>
            <option value="days">{t('units.days')}</option>
          </Select>
        )}
      </FormField>
    </div>
  );
}
