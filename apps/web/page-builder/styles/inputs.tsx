'use client';

import { Input, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  LENGTH_UNITS,
  type Length,
  type LengthBounds,
  type LengthUnit,
} from '@openeduro/page-document/styles/values';

export type Translate = ReturnType<typeof useTranslations<'web.builder'>>;

/** What a control gets: the value shown on the edited device and state, how to change it, and its field's name. */
export interface ControlProps<T> {
  value: T | undefined;
  onChange: (value: T) => void;
  /**
   * A value still moving (a colour being picked): shown in the preview only, without changing the page; `onChange`
   * follows once it is chosen.
   */
  onLiveChange?: (value: T) => void;
  /** Typing started: remember the styles, so a value left unreadable changes nothing. */
  onEditStart: () => void;
  /** The field was left with a value that cannot be used: bring back the styles from when typing started. */
  onEditCancel: () => void;
  /** The property's name, to name controls that would otherwise share a name with other fields' controls. */
  label: string;
  labelledBy: string;
  describedBy: string;
}

export type EditProps = Pick<ControlProps<unknown>, 'onEditStart' | 'onEditCancel' | 'describedBy'>;

/** What a control's inner fields share with it: the edit's start and cancel, and the field's note. */
export const editProps = ({ onEditStart, onEditCancel, describedBy }: EditProps): EditProps => ({
  onEditStart,
  onEditCancel,
  describedBy,
});

/** Whether a typed number is in range and, with a step, a multiple of it. */
export function isAllowedNumber(
  text: string,
  [min, max]: readonly [number, number],
  step?: number,
): boolean {
  const number = Number(text);
  if (text.trim() === '' || !Number.isFinite(number) || number < min || number > max) return false;
  if (step === undefined) return true;
  const steps = number / step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

/** An error message that is announced when it appears, and linked to its field. */
export function FieldError({ id, message }: { id: string; message: string | null }) {
  return (
    <div aria-live="polite">
      {message ? (
        <p id={id} className="text-xs text-danger-foreground">
          {message}
        </p>
      ) : null}
    </div>
  );
}

interface NumberInputProps {
  value: number | undefined;
  range: readonly [number, number];
  /** Only multiples of it (100 for a font weight, 1 for a count). */
  step?: number;
  onCommit: (value: number) => void;
  /** With it, an emptied field is allowed and means "not set". */
  onClear?: () => void;
  onEditStart: () => void;
  onEditCancel: () => void;
  label?: string;
  labelledBy?: string;
  describedBy: string;
}

/**
 * A number typed by hand. The preview follows every allowed value while typing; if the field is left with a value
 * that is not allowed, the styles from before the edit come back, so a mistyped number changes nothing.
 */
export function NumberInput({
  value,
  range,
  step,
  onCommit,
  onClear,
  onEditStart,
  onEditCancel,
  label,
  labelledBy,
  describedBy,
}: NumberInputProps) {
  const t = useTranslations('web.builder');
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  // A number field reports an entry it cannot read ("-", "1e") as empty: it is wrong, not cleared.
  const [unreadable, setUnreadable] = useState(false);
  const cleared = onClear !== undefined && draft?.trim() === '' && !unreadable;
  const valid = draft === null || cleared || (!unreadable && isAllowedNumber(draft, range, step));
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {label ? (
        <label htmlFor={inputId} className="text-xs text-text-primary">
          {label}
        </label>
      ) : null}
      <Input
        id={inputId}
        type="number"
        inputMode="decimal"
        min={range[0]}
        max={range[1]}
        step={step ?? 'any'}
        value={draft ?? (value === undefined ? '' : String(value))}
        invalid={!valid}
        {...(labelledBy ? { 'aria-labelledby': labelledBy } : {})}
        aria-describedby={valid ? describedBy : `${describedBy} ${errorId}`}
        className="h-8 text-sm"
        onFocus={onEditStart}
        onChange={(event) => {
          const text = event.target.value;
          const badInput = event.target.validity.badInput;
          setDraft(text);
          setUnreadable(badInput);
          if (badInput) return;
          if (onClear && text.trim() === '') onClear();
          else if (isAllowedNumber(text, range, step)) onCommit(Number(text));
        }}
        onBlur={() => {
          if (!valid) onEditCancel();
          setDraft(null);
          setUnreadable(false);
        }}
      />
      <FieldError
        id={errorId}
        message={valid ? null : t('numberRange', { min: range[0], max: range[1] })}
      />
    </div>
  );
}

/** Rem and em follow the default 16 px root size, so switching the unit keeps the size; other units are clamped. */
export function convertLength(length: Length, unit: LengthUnit, bounds: LengthBounds): Length {
  const relative = (u: LengthUnit) => u === 'rem' || u === 'em';
  const value =
    length.unit === 'px' && relative(unit)
      ? length.value / 16
      : relative(length.unit) && unit === 'px'
        ? length.value * 16
        : length.value;
  const [min, max] = bounds[unit] ?? [value, value];
  return { value: Number(Math.min(max, Math.max(min, value)).toFixed(4)), unit };
}

export const unitsOf = (bounds: LengthBounds): LengthUnit[] =>
  LENGTH_UNITS.filter((unit) => bounds[unit]);

export const firstUnitOf = (bounds: LengthBounds): LengthUnit => unitsOf(bounds)[0] ?? 'px';

export const asUnit = (text: string): LengthUnit | undefined =>
  LENGTH_UNITS.find((unit) => unit === text);

/** A unit, or a keyword offered in its place (`auto`, `none`, a unitless number). */
export function UnitSelect({
  value,
  options,
  label,
  onChange,
  describedBy,
}: {
  value: string;
  options: readonly { value: string; label: string }[];
  label: string;
  onChange: (value: string) => void;
  describedBy: string;
}) {
  const t = useTranslations('web.builder');
  return (
    <Select
      value={value}
      aria-label={`${label}: ${t('unit')}`}
      aria-describedby={describedBy}
      className="h-8 w-auto min-w-20 shrink-0 text-sm"
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  );
}

export const unitOptions = (bounds: LengthBounds) =>
  unitsOf(bounds).map((unit) => ({ value: unit, label: unit }));
