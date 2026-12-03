'use client';

import { Button, Input, Select } from '@openeduro/ui';
import { createUsePuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type ComponentType } from 'react';
import {
  ALIGNMENTS,
  COLUMNS,
  FONT_SIZE,
  SIDES,
  SPACING,
  deviceForWidth,
  resolveValue,
  sanitizeResponsive,
  withOverride,
  withoutOverride,
  type Align,
  type Device,
  type Responsive,
  type Spacing,
} from '../../../lib/responsive-values';

const usePuck = createUsePuck();

/** The device of the editor's current preview width (mockup `Builder`: "Edytujesz: Tablet"). */
function useEditedDevice(): Device {
  return deviceForWidth(usePuck((state) => state.appState.ui.viewports.current.width));
}

/** What a control gets: the value in effect on the edited device, and how to change it. */
export interface ControlProps<T> {
  value: T;
  onChange: (value: T) => void;
  labelledBy: string;
  describedBy: string;
}

const inRange = (text: string, { min, max }: { min: number; max: number }) => {
  const number = Number(text);
  return text.trim() !== '' && Number.isFinite(number) && number >= min && number <= max;
};

/**
 * A number typed by hand. The preview follows every value in range while typing; if the field is left with a
 * value out of range, the value from before the edit comes back, so a mistyped number changes nothing.
 */
function NumberInput({
  value,
  range,
  onCommit,
  label,
  labelledBy,
  describedBy,
}: {
  value: number;
  range: { min: number; max: number };
  onCommit: (value: number) => void;
  label?: string;
  labelledBy?: string;
  describedBy: string;
}) {
  const t = useTranslations('web.builder');
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const before = useRef(value);
  const valid = draft === null || inRange(draft, range);
  return (
    <div className="flex flex-col gap-1">
      {label ? (
        <label htmlFor={inputId} className="text-xs text-text-primary">
          {label}
        </label>
      ) : null}
      <Input
        id={inputId}
        type="number"
        inputMode="decimal"
        min={range.min}
        max={range.max}
        value={draft ?? String(value)}
        invalid={!valid}
        {...(labelledBy ? { 'aria-labelledby': labelledBy } : {})}
        aria-describedby={valid ? describedBy : `${describedBy} ${errorId}`}
        className="h-9"
        onFocus={() => {
          before.current = value;
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          if (inRange(event.target.value, range)) onCommit(Number(event.target.value));
        }}
        onBlur={() => {
          if (!valid && value !== before.current) onCommit(before.current);
          setDraft(null);
        }}
      />
      {valid ? null : (
        <p id={errorId} className="text-xs text-danger-foreground">
          {t('numberRange', range)}
        </p>
      )}
    </div>
  );
}

export function FontSizeControl({
  value,
  onChange,
  labelledBy,
  describedBy,
}: ControlProps<number>) {
  return (
    <NumberInput
      value={value}
      range={FONT_SIZE}
      onCommit={onChange}
      labelledBy={labelledBy}
      describedBy={describedBy}
    />
  );
}

export function ColumnsControl({ value, onChange, labelledBy, describedBy }: ControlProps<number>) {
  const t = useTranslations('web.builder');
  const counts = Array.from({ length: COLUMNS.max - COLUMNS.min + 1 }, (_, i) => COLUMNS.min + i);
  return (
    <Select
      value={String(value)}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="h-9"
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {counts.map((count) => (
        <option key={count} value={count}>
          {t('columnsCount', { count })}
        </option>
      ))}
    </Select>
  );
}

/** Native radios: the arrow keys move between them, and the fieldset's legend names the group. */
export function AlignControl({ value, onChange, describedBy }: ControlProps<Align>) {
  const t = useTranslations('web.builder');
  const name = useId();
  return (
    <div className="flex flex-wrap gap-3">
      {ALIGNMENTS.map((align) => (
        <label key={align} className="flex items-center gap-1.5 text-sm text-text-primary">
          <input
            type="radio"
            name={name}
            value={align}
            checked={value === align}
            aria-describedby={describedBy}
            onChange={() => onChange(align)}
          />
          {t(`alignments.${align}`)}
        </label>
      ))}
    </div>
  );
}

export function SpacingControl({ value, onChange, describedBy }: ControlProps<Spacing>) {
  const t = useTranslations('web.builder');
  return (
    <div className="grid grid-cols-2 gap-2">
      {SIDES.map((side) => (
        <NumberInput
          key={side}
          label={t(`sides.${side}`)}
          value={value[side]}
          range={SPACING}
          // Rebuilt from the four sides, so nothing else in a stored value is written back.
          onCommit={(next) =>
            onChange({
              top: value.top,
              right: value.right,
              bottom: value.bottom,
              left: value.left,
              [side]: next,
            })
          }
          describedBy={describedBy}
        />
      ))}
    </div>
  );
}

export type FieldLabel = 'fontSize' | 'align' | 'padding' | 'columns';

/**
 * A per-device field (PLAN 1.9, ADR 0019, mockup `Builder`): it edits the value of the device the editor previews,
 * says where an inherited value comes from, and lets a tablet or phone value inherit again.
 */
export function ResponsiveField<T>({
  label,
  isValid,
  fallback,
  Control,
  value: raw,
  onChange,
}: {
  label: FieldLabel;
  isValid: (value: unknown) => value is T;
  /** The block's own default, so the field shows what the page renders when nothing valid is stored. */
  fallback: T;
  Control: ComponentType<ControlProps<T>>;
  value: unknown;
  onChange: (value: Responsive<T>) => void;
}) {
  const t = useTranslations('web.builder');
  const legendId = useId();
  const noteId = useId();
  const device = useEditedDevice();
  const value = sanitizeResponsive(raw, isValid, fallback);
  const { value: current, from } = resolveValue(value, device);
  const inherited = from !== device;
  const deviceName = (of: Device) => t(`devices.${of}`);
  return (
    <fieldset data-oe-field className="flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend id={legendId} className="mb-1 text-sm font-medium text-text-primary">
        {t(`fields.${label}`)}
      </legend>
      <p id={noteId} className="text-xs text-text-secondary">
        {t('editing', { device: deviceName(device) })}
        {inherited ? ` · ${t('inherited', { device: deviceName(from) })}` : null}
      </p>
      <Control
        value={current}
        onChange={(next) => onChange(withOverride(value, device, next))}
        labelledBy={legendId}
        describedBy={noteId}
      />
      {device === 'desktop' ? null : (
        // Stays in place while there is nothing to restore, so the keyboard focus is not lost.
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          aria-disabled={inherited}
          onClick={() => {
            if (!inherited) onChange(withoutOverride(value, device));
          }}
        >
          {t('restore')}
        </Button>
      )}
    </fieldset>
  );
}
