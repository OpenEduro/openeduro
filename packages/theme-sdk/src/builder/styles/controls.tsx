'use client';

import { Button, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { tableData } from '@openeduro/page-document/content';
import {
  CORNERS,
  type AspectRatio,
  type Corners,
  type Gap,
} from '@openeduro/page-document/styles/grammars';
import { EditorThemeContext } from '../theme-context';
import { KEYWORD_OPTIONS, optionKey, type KeywordProperty } from '../keywords';
import {
  COLUMN_WIDTH_BOUNDS,
  FONT_WEIGHT_RANGE,
  GRID_COLUMNS,
  LINE_HEIGHT_BOUNDS,
  LINE_HEIGHT_RANGE,
  ROW_HEIGHT_BOUNDS,
  TEXT_ALIGNS,
  type LineHeight,
} from '@openeduro/page-document/styles/properties';
import {
  COLOR_TOKENS,
  colorPickerValue,
  parseColorInput,
  type Color,
  type Length,
  type LengthBounds,
} from '@openeduro/page-document/styles/values';
import {
  NumberInput,
  UnitSelect,
  asUnit,
  convertLength,
  editProps,
  firstUnitOf,
  unitOptions,
  type ControlProps,
  type EditProps,
} from './inputs';
import { usePuck } from './panel-state';

/** A length: a number and its unit, the unit chosen before a number is typed when nothing is set yet. */
export function LengthInput({
  value,
  bounds,
  onChange,
  label,
  labelledBy,
  keywords = [],
  onClear,
  ...edit
}: EditProps & {
  value: Length | string | undefined;
  bounds: LengthBounds;
  onChange: (value: Length | string) => void;
  /** The name of the field, shown above it when there is no legend to label it. */
  label: string;
  labelledBy?: string;
  /** Keywords offered with the units (`auto`, `none`). */
  keywords?: readonly ('auto' | 'none')[];
  /** With it, an emptied field is allowed and means "not set". */
  onClear?: () => void;
}) {
  const t = useTranslations('web.builder');
  const labelId = useId();
  const [pendingUnit, setPendingUnit] = useState(firstUnitOf(bounds));
  // A unit chosen over a keyword (auto → px): the number is typed next, then stored.
  const [unitChosen, setUnitChosen] = useState(false);
  const length = typeof value === 'object' ? value : undefined;
  const keyword = typeof value === 'string' && !unitChosen ? value : undefined;
  const unit = length?.unit ?? pendingUnit;
  // Its own name goes above the number and the unit, so the two stay on one line.
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {labelledBy ? null : (
        <span id={labelId} className="text-xs text-text-primary">
          {label}
        </span>
      )}
      <div className="flex items-start gap-2">
        <NumberInput
          value={length?.value}
          range={bounds[unit] ?? [0, 0]}
          onCommit={(next) => {
            setUnitChosen(false);
            onChange({ value: next, unit });
          }}
          {...(onClear ? { onClear } : {})}
          labelledBy={labelledBy ?? labelId}
          {...edit}
        />
        <UnitSelect
          value={keyword ?? unit}
          options={[
            ...unitOptions(bounds),
            ...keywords.map((option) => ({ value: option, label: t(`keywords.${option}`) })),
          ]}
          label={label}
          describedBy={edit.describedBy}
          onChange={(next) => {
            const nextUnit = asUnit(next);
            if (nextUnit) {
              setPendingUnit(nextUnit);
              if (length) onChange(convertLength(length, nextUnit, bounds));
              else setUnitChosen(true);
              return;
            }
            const nextKeyword = keywords.find((option) => option === next);
            setUnitChosen(false);
            if (nextKeyword) onChange(nextKeyword);
          }}
        />
      </div>
    </div>
  );
}

export function lengthControl(bounds: LengthBounds) {
  return function LengthControl(props: ControlProps<Length>) {
    const { value, onChange, label, labelledBy } = props;
    const edit = editProps(props);
    return (
      <LengthInput
        value={value}
        bounds={bounds}
        label={label}
        labelledBy={labelledBy}
        onChange={(next) => {
          if (typeof next === 'object') onChange(next);
        }}
        {...edit}
      />
    );
  };
}

/** A length or a keyword (`auto` for sizes, `none` for maximum sizes), the keyword chosen with the units. */
export function lengthOrControl<K extends 'auto' | 'none'>(
  bounds: LengthBounds,
  keywords: readonly K[],
) {
  return function LengthOrControl(props: ControlProps<Length | K>) {
    const { value, onChange, label, labelledBy } = props;
    const edit = editProps(props);
    return (
      <LengthInput
        value={value}
        bounds={bounds}
        label={label}
        labelledBy={labelledBy}
        keywords={keywords}
        onChange={(next) => {
          const keyword = keywords.find((option) => option === next);
          if (keyword) onChange(keyword);
          else if (typeof next === 'object') onChange(next);
        }}
        {...edit}
      />
    );
  };
}

const UNITLESS = 'unitless';

/** A multiple of the font size (no unit), or a length. */
export function LineHeightControl(props: ControlProps<LineHeight>) {
  const { value, onChange, label, labelledBy } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const [pending, setPending] = useState<string>(UNITLESS);
  const choice = typeof value === 'number' ? UNITLESS : (value?.unit ?? pending);
  const unit = asUnit(choice);
  const range = unit ? (LINE_HEIGHT_BOUNDS[unit] ?? [0, 0]) : LINE_HEIGHT_RANGE;
  const clamp = (number: number) => Math.min(range[1], Math.max(range[0], number));
  return (
    <div className="flex items-start gap-2">
      <NumberInput
        value={typeof value === 'number' ? value : value?.value}
        range={range}
        onCommit={(next) => onChange(unit ? { value: next, unit } : next)}
        labelledBy={labelledBy}
        {...edit}
      />
      <UnitSelect
        value={choice}
        options={[
          { value: UNITLESS, label: t('keywords.unitless') },
          ...unitOptions(LINE_HEIGHT_BOUNDS),
        ]}
        label={label}
        describedBy={edit.describedBy}
        onChange={(next) => {
          setPending(next);
          if (value === undefined) return;
          const nextUnit = asUnit(next);
          const number = typeof value === 'number' ? value : value.value;
          const nextRange = nextUnit ? (LINE_HEIGHT_BOUNDS[nextUnit] ?? [0, 0]) : LINE_HEIGHT_RANGE;
          const kept = Math.min(nextRange[1], Math.max(nextRange[0], clamp(number)));
          onChange(nextUnit ? { value: kept, unit: nextUnit } : kept);
        }}
      />
    </div>
  );
}

export function numberControl(range: readonly [number, number], step?: number) {
  return function NumberControl(props: ControlProps<number>) {
    const { value, onChange, labelledBy } = props;
    const edit = editProps(props);
    return (
      <NumberInput
        value={value}
        range={range}
        {...(step === undefined ? {} : { step })}
        onCommit={onChange}
        labelledBy={labelledBy}
        {...edit}
      />
    );
  };
}

/** A choice from a list, with "Default" shown until something is chosen. */
export function Choice<T extends string | number>({
  value,
  options,
  labelOf,
  onChange,
  labelledBy,
  label,
  describedBy,
}: {
  value: T | undefined;
  options: readonly T[];
  labelOf: (option: T) => string;
  onChange: (value: T) => void;
  /** The id of the element naming it, or its name. */
  labelledBy?: string;
  label?: string;
  describedBy: string;
}) {
  const t = useTranslations('web.builder');
  return (
    <Select
      value={value === undefined ? '' : String(value)}
      {...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': label })}
      aria-describedby={describedBy}
      className="h-8 text-sm"
      onChange={(event) => {
        const next = options.find((option) => String(option) === event.target.value);
        if (next !== undefined) onChange(next);
      }}
    >
      {value === undefined ? (
        <option value="" disabled>
          {t('default')}
        </option>
      ) : null}
      {options.map((option) => (
        <option key={option} value={String(option)}>
          {labelOf(option)}
        </option>
      ))}
    </Select>
  );
}

/** A keyword chosen from a list, each named by `web.builder.options.<property>.<keyword>`. */
export function keywordControl<P extends KeywordProperty>(property: P) {
  type Keyword = (typeof KEYWORD_OPTIONS)[P][number];
  return function KeywordControl({
    value,
    onChange,
    labelledBy,
    describedBy,
  }: ControlProps<Keyword>) {
    const t = useTranslations('web.builder');
    // Every option has its message: `keywords.test.ts` checks it in both languages.
    const labels = t.raw(`options.${property}`) as Record<string, string>;
    const options: readonly Keyword[] = KEYWORD_OPTIONS[property];
    return (
      <Choice
        value={value}
        options={options}
        labelOf={(option) => labels[optionKey(option)] ?? option}
        onChange={onChange}
        labelledBy={labelledBy}
        describedBy={describedBy}
      />
    );
  };
}

const FONT_WEIGHTS = Array.from(
  { length: (FONT_WEIGHT_RANGE[1] - FONT_WEIGHT_RANGE[0]) / 100 + 1 },
  (_, index) => FONT_WEIGHT_RANGE[0] + index * 100,
);

export function FontWeightControl({
  value,
  onChange,
  labelledBy,
  describedBy,
}: ControlProps<number>) {
  return (
    <Choice
      value={value}
      options={FONT_WEIGHTS}
      labelOf={String}
      onChange={onChange}
      labelledBy={labelledBy}
      describedBy={describedBy}
    />
  );
}

export function ColumnsControl({ value, onChange, labelledBy, describedBy }: ControlProps<number>) {
  const t = useTranslations('web.builder');
  const counts = Array.from(
    { length: GRID_COLUMNS.max - GRID_COLUMNS.min + 1 },
    (_, index) => GRID_COLUMNS.min + index,
  );
  return (
    <Choice
      value={value}
      options={counts}
      labelOf={(count) => t('columnsCount', { count })}
      onChange={onChange}
      labelledBy={labelledBy}
      describedBy={describedBy}
    />
  );
}

/** Native radios: the arrow keys move between them, and the fieldset's legend names the group. */
export function TextAlignControl({
  value,
  onChange,
  describedBy,
}: ControlProps<(typeof TEXT_ALIGNS)[number]>) {
  const t = useTranslations('web.builder');
  const name = useId();
  return (
    <div className="flex flex-wrap gap-3">
      {TEXT_ALIGNS.map((align) => (
        <label key={align} className="flex items-center gap-1.5 text-sm text-text-primary">
          <input
            type="radio"
            name={name}
            checked={value === align}
            aria-describedby={describedBy}
            onChange={() => onChange(align)}
          />
          {t(`options.textAlign.${align}`)}
        </label>
      ))}
    </div>
  );
}

/** One gap for rows and columns, or each its own after unticking "the same gap". */
export function gapControl(bounds: LengthBounds) {
  return function GapControl(props: ControlProps<Gap>) {
    const { value, onChange, label } = props;
    const edit = editProps(props);
    const t = useTranslations('web.builder');
    const linkedId = useId();
    const split = value !== undefined && 'row' in value ? value : undefined;
    const single = value !== undefined && !('row' in value) ? value : undefined;
    const zero: Length = { value: 0, unit: firstUnitOf(bounds) };
    const length = (next: Length | string) => (typeof next === 'object' ? next : undefined);
    return (
      <div className="flex flex-col gap-2">
        <label htmlFor={linkedId} className="flex items-center gap-2 text-sm text-text-primary">
          <input
            id={linkedId}
            type="checkbox"
            checked={!split}
            aria-describedby={edit.describedBy}
            onChange={() => {
              if (split) onChange(split.row);
              else onChange({ row: single ?? zero, column: single ?? zero });
            }}
          />
          {t('gap.linked')}
        </label>
        {split ? (
          (['row', 'column'] as const).map((axis) => (
            <LengthInput
              key={axis}
              value={split[axis]}
              bounds={bounds}
              label={t(`gap.${axis}`)}
              onChange={(next) => {
                const kept = length(next);
                if (kept) onChange({ ...split, [axis]: kept });
              }}
              {...edit}
            />
          ))
        ) : (
          <LengthInput
            value={single}
            bounds={bounds}
            label={label}
            onChange={(next) => {
              const kept = length(next);
              if (kept) onChange(kept);
            }}
            {...edit}
          />
        )}
      </div>
    );
  };
}

const RATIO_RANGE = [1, 100] as const;

export function AspectRatioControl(props: ControlProps<AspectRatio>) {
  const { value, onChange, labelledBy } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const custom = typeof value === 'object' ? value : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Choice
        value={value === undefined ? undefined : custom ? 'custom' : 'auto'}
        options={['auto', 'custom'] as const}
        labelOf={(option) => t(`aspectRatio.${option}`)}
        onChange={(next) =>
          onChange(next === 'auto' ? 'auto' : (custom ?? { width: 16, height: 9 }))
        }
        labelledBy={labelledBy}
        describedBy={edit.describedBy}
      />
      {custom ? (
        <div className="grid grid-cols-2 gap-2">
          {(['width', 'height'] as const).map((side) => (
            <NumberInput
              key={side}
              label={t(`aspectRatio.${side}`)}
              value={custom[side]}
              range={RATIO_RANGE}
              onCommit={(next) => onChange({ ...custom, [side]: next })}
              {...edit}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The four corners in one unit, each its own radius. */
export function cornersControl(bounds: LengthBounds) {
  return function CornersControl(props: ControlProps<Corners>) {
    const { value, onChange, label } = props;
    const edit = editProps(props);
    const t = useTranslations('web.builder');
    const [pendingUnit, setPendingUnit] = useState(firstUnitOf(bounds));
    const unit = value?.topLeft.unit ?? pendingUnit;
    const inUnit = (corner: (typeof CORNERS)[number]): Length =>
      value ? convertLength(value[corner], unit, bounds) : { value: 0, unit };
    const all = (change: (corner: (typeof CORNERS)[number]) => Length): Corners => ({
      topLeft: change('topLeft'),
      topRight: change('topRight'),
      bottomRight: change('bottomRight'),
      bottomLeft: change('bottomLeft'),
    });
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          {CORNERS.map((corner) => (
            <NumberInput
              key={corner}
              label={t(`corners.${corner}`)}
              value={value ? inUnit(corner).value : undefined}
              range={bounds[unit] ?? [0, 0]}
              onCommit={(next) =>
                onChange(all((other) => (other === corner ? { value: next, unit } : inUnit(other))))
              }
              {...edit}
            />
          ))}
        </div>
        <UnitSelect
          value={unit}
          options={unitOptions(bounds)}
          label={label}
          describedBy={edit.describedBy}
          onChange={(next) => {
            const nextUnit = asUnit(next);
            if (!nextUnit) return;
            setPendingUnit(nextUnit);
            if (value) onChange(all((corner) => convertLength(value[corner], nextUnit, bounds)));
          }}
        />
      </div>
    );
  };
}

/**
 * The sizes of a table's columns (in %) or rows (in px), one field per column or row of the selected table, each
 * automatic until set: the alternative to dragging and the handles' arrow keys on the page (WCAG 2.5.7).
 */
export function partSizesControl(property: 'columnWidths' | 'rowHeights') {
  const unit = property === 'columnWidths' ? '%' : 'px';
  const range = (property === 'columnWidths' ? COLUMN_WIDTH_BOUNDS : ROW_HEIGHT_BOUNDS)[unit] ?? [
    0, 0,
  ];
  return function PartSizesControl({
    value,
    onChange,
    onEditStart,
    onEditCancel,
    describedBy,
  }: ControlProps<(Length | null)[]>) {
    const t = useTranslations('web.builder');
    const rows = usePuck((puck) => puck.selectedItem?.props.rows);
    const table = tableData({ rows });
    const count = property === 'columnWidths' ? (table.rows[0]?.length ?? 0) : table.rows.length;
    const sizes = Array.from({ length: count }, (_, index) => value?.[index] ?? null);
    const set = (index: number, size: Length | null) =>
      onChange(sizes.map((current, position) => (position === index ? size : current)));
    return (
      <ol className="flex flex-col gap-2">
        {sizes.map((size, index) => {
          const name = t(`partSizes.${property}`, { number: index + 1 });
          return (
            <li key={index} className="flex items-end gap-2">
              <NumberInput
                value={size?.value}
                range={range}
                label={`${name} (${unit})`}
                onCommit={(next) => set(index, { value: next, unit })}
                onEditStart={onEditStart}
                onEditCancel={onEditCancel}
                describedBy={describedBy}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t('partSizes.autoLabel', { name })}
                aria-disabled={size === null}
                onClick={() => {
                  if (size) set(index, null);
                }}
              >
                {t('partSizes.auto')}
              </Button>
            </li>
          );
        })}
      </ol>
    );
  };
}

const NO_COLOR = 'none';

/**
 * A theme colour or an own colour: the choice takes most of the row, the colour itself the rest, as a swatch that
 * opens the browser's colour picker (the developer's request in B3: no field to type a HEX). Choosing "Own colour"
 * keeps the colour shown, ready to be changed in the picker.
 */
export function ColorControl({
  value,
  onChange,
  onLiveChange,
  label,
  labelledBy,
  describedBy,
}: ControlProps<Color>) {
  const t = useTranslations('web.builder');
  const picker = useRef<HTMLInputElement>(null);
  // The colour the picker is on while it moves; the page changes once, when it closes.
  const [draft, setDraft] = useState<string | null>(null);
  const frame = useRef(0);
  const latest = useRef({ onChange, onLiveChange });
  useEffect(() => {
    latest.current = { onChange, onLiveChange };
  });
  useEffect(() => {
    const input = picker.current;
    if (!input) return undefined;
    // The browser's own change event: the picker was closed on a colour.
    const choose = () => {
      cancelAnimationFrame(frame.current);
      setDraft(null);
      const hex = parseColorInput(input.value);
      if (hex) latest.current.onChange(hex);
    };
    input.addEventListener('change', choose);
    return () => {
      cancelAnimationFrame(frame.current);
      input.removeEventListener('change', choose);
    };
  }, []);
  // A theme colour shows, and becomes the creator's own, as the page's theme has it (ADR 0040).
  const palette = useContext(EditorThemeContext)?.colors;
  const token = typeof value === 'object' ? value.token : '';
  return (
    <div className="flex items-center gap-2">
      <Select
        value={value === undefined ? NO_COLOR : token}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="h-8 min-w-0 flex-[4] text-sm"
        onChange={(event) => {
          const next = COLOR_TOKENS.find((option) => option === event.target.value);
          if (next) onChange({ token: next });
          else if (value !== undefined) onChange(colorPickerValue(value, palette));
        }}
      >
        {value === undefined ? (
          <option value={NO_COLOR} disabled>
            {t('default')}
          </option>
        ) : null}
        <option value="">{t('colorCustom')}</option>
        {COLOR_TOKENS.map((option) => (
          <option key={option} value={option}>
            {t(`colors.${option}`)}
          </option>
        ))}
      </Select>
      <span className="relative flex h-8 min-w-0 flex-1">
        <input
          ref={picker}
          type="color"
          value={draft ?? colorPickerValue(value, palette)}
          aria-label={`${label}: ${t('colorPicker')}`}
          aria-describedby={describedBy}
          className="h-8 w-full cursor-pointer rounded-md border border-control-border bg-surface p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onChange={(event) => {
            const hex = parseColorInput(event.target.value);
            setDraft(event.target.value);
            const preview = latest.current.onLiveChange;
            if (!hex || !preview) return;
            // At most one preview per frame, however fast the picker moves.
            cancelAnimationFrame(frame.current);
            frame.current = requestAnimationFrame(() => preview(hex));
          }}
        />
        {/* No colour yet: the swatch is crossed out rather than showing the picker's black. */}
        {value === undefined && draft === null ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0.5 rounded-sm bg-surface bg-[linear-gradient(135deg,transparent_46%,var(--border-strong)_46%,var(--border-strong)_54%,transparent_54%)]"
          />
        ) : null}
      </span>
    </div>
  );
}
