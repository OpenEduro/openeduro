'use client';

import { Button, Input, Select } from '@openeduro/ui';
import { createUsePuck } from '@puckeditor/core';
import { useFormatter, useTranslations } from 'next-intl';
import {
  createContext,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { STATES, deviceForWidth, type Device, type State } from '../../../lib/page-styles/devices';
import {
  contrastOf,
  resolveStyle,
  sanitizeStyles,
  withStyle,
  withoutStyle,
  type Declarations,
  type Styles,
} from '../../../lib/page-styles/model';
import { tableData } from '../../../lib/page-content';
import {
  ALIGN_ITEMS,
  COLUMN_WIDTH_BOUNDS,
  DISPLAYS,
  FLEX_DIRECTIONS,
  FLEX_WRAPS,
  FONT_SIZE_BOUNDS,
  GAP_BOUNDS,
  GRID_COLUMNS,
  JUSTIFY_CONTENTS,
  NORMAL_ONLY_PROPERTIES,
  PADDING_BOUNDS,
  ROW_HEIGHT_BOUNDS,
  TEXT_ALIGNS,
  type PropertyName,
  type PropertyValue,
} from '../../../lib/page-styles/properties';
import {
  COLOR_TOKENS,
  LENGTH_UNITS,
  SIDES,
  colorHex,
  colorPickerValue,
  parseColorInput,
  type Color,
  type Length,
  type LengthBounds,
  type LengthUnit,
  type Sides,
} from '../../../lib/page-styles/values';

const usePuck = createUsePuck();

/** The device of the editor's current preview width (mockup `Builder`: "Edytujesz: Tablet"). */
export function useEditedDevice(): Device {
  return deviceForWidth(usePuck((state) => state.appState.ui.viewports.current.width));
}

/** Only an interactive block can be focused or pressed; the others offer the normal look and hover. */
const INTERACTIVE_BLOCKS = new Set(['Button']);
const PASSIVE_STATES: readonly State[] = ['normal', 'hover'];

const EditingState = createContext<{ state: State; setState: (state: State) => void }>({
  state: 'normal',
  setState: () => undefined,
});

/** Which state (normal, hover, focus, active) every style field edits; one choice for the whole panel. */
export function EditingStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>('normal');
  const value = useMemo(() => ({ state, setState }), [state]);
  return <EditingState.Provider value={value}>{children}</EditingState.Provider>;
}

/** The states the selected block offers, and the one being edited among them. */
function useEditedState(): {
  state: State;
  states: readonly State[];
  setState: (s: State) => void;
} {
  const { state, setState } = useContext(EditingState);
  const type = usePuck((puck) => puck.selectedItem?.type);
  const states = type !== undefined && INTERACTIVE_BLOCKS.has(type) ? STATES : PASSIVE_STATES;
  return { state: states.includes(state) ? state : 'normal', states, setState };
}

/** Above the fields: the device being edited (from the preview) and the state, chosen with native radios. */
export function StateSwitcher() {
  const t = useTranslations('web.builder');
  const device = useEditedDevice();
  const { state, states, setState } = useEditedState();
  const name = useId();
  return (
    <fieldset data-oe-field className="mb-4 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-1 text-sm font-medium text-text-primary">{t('stateLabel')}</legend>
      <p className="text-xs text-text-secondary">
        {t('editing', { device: t(`devices.${device}`) })}
        {state === 'normal' ? null : ` · ${t(`states.${state}`)}`}
      </p>
      <div className="flex flex-wrap gap-3">
        {states.map((option) => (
          <label key={option} className="flex items-center gap-1.5 text-sm text-text-primary">
            <input
              type="radio"
              name={name}
              checked={state === option}
              onChange={() => setState(option)}
            />
            {t(`states.${option}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a control gets: the value shown on the edited device and state, how to change it, and its field's name. */
interface ControlProps<T> {
  value: T | undefined;
  onChange: (value: T) => void;
  /** Typing started: remember the styles, so a value left unreadable changes nothing. */
  onEditStart: () => void;
  /** The field was left with a value that cannot be used: bring back the styles from when typing started. */
  onEditCancel: () => void;
  /** The property's name, to name controls that would otherwise share a name with other fields' controls. */
  label: string;
  labelledBy: string;
  describedBy: string;
}

const inRange = (text: string, [min, max]: readonly [number, number]) => {
  const number = Number(text);
  return text.trim() !== '' && Number.isFinite(number) && number >= min && number <= max;
};

/** An error message that is announced when it appears, and linked to its field. */
function FieldError({ id, message }: { id: string; message: string | null }) {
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

/**
 * A number typed by hand. The preview follows every value in range while typing; if the field is left with a
 * value out of range, the styles from before the edit come back, so a mistyped number changes nothing.
 */
function NumberInput({
  value,
  range,
  onCommit,
  onEditStart,
  onEditCancel,
  label,
  labelledBy,
  describedBy,
}: {
  value: number | undefined;
  range: readonly [number, number];
  onCommit: (value: number) => void;
  onEditStart: () => void;
  onEditCancel: () => void;
  label?: string;
  labelledBy?: string;
  describedBy: string;
}) {
  const t = useTranslations('web.builder');
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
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
        min={range[0]}
        max={range[1]}
        value={draft ?? (value === undefined ? '' : String(value))}
        invalid={!valid}
        {...(labelledBy ? { 'aria-labelledby': labelledBy } : {})}
        aria-describedby={valid ? describedBy : `${describedBy} ${errorId}`}
        className="h-9"
        onFocus={onEditStart}
        onChange={(event) => {
          setDraft(event.target.value);
          if (inRange(event.target.value, range)) onCommit(Number(event.target.value));
        }}
        onBlur={() => {
          if (!valid) onEditCancel();
          setDraft(null);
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
function convertLength(length: Length, unit: LengthUnit, bounds: LengthBounds): Length {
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

function UnitSelect({
  unit,
  bounds,
  label,
  onChange,
  describedBy,
}: {
  unit: LengthUnit;
  bounds: LengthBounds;
  label: string;
  onChange: (unit: LengthUnit) => void;
  describedBy: string;
}) {
  const t = useTranslations('web.builder');
  return (
    <Select
      value={unit}
      aria-label={`${label}: ${t('unit')}`}
      aria-describedby={describedBy}
      className="h-9 w-20"
      onChange={(event) => {
        const next = LENGTH_UNITS.find((option) => option === event.target.value);
        if (next) onChange(next);
      }}
    >
      {LENGTH_UNITS.filter((option) => bounds[option]).map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </Select>
  );
}

const firstUnitOf = (bounds: LengthBounds): LengthUnit =>
  LENGTH_UNITS.find((unit) => bounds[unit]) ?? 'px';

function lengthControl(bounds: LengthBounds) {
  return function LengthControl({
    value,
    onChange,
    onEditStart,
    onEditCancel,
    label,
    labelledBy,
    describedBy,
  }: ControlProps<Length>) {
    // The unit chosen before a number is typed, when nothing is set yet.
    const [pendingUnit, setPendingUnit] = useState(firstUnitOf(bounds));
    const unit = value?.unit ?? pendingUnit;
    return (
      <div className="flex items-start gap-2">
        <NumberInput
          value={value?.value}
          range={bounds[unit] ?? [0, 0]}
          onCommit={(next) => onChange({ value: next, unit })}
          onEditStart={onEditStart}
          onEditCancel={onEditCancel}
          labelledBy={labelledBy}
          describedBy={describedBy}
        />
        <UnitSelect
          unit={unit}
          bounds={bounds}
          label={label}
          describedBy={describedBy}
          onChange={(next) => {
            setPendingUnit(next);
            if (value) onChange(convertLength(value, next, bounds));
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
function partSizesControl(property: 'columnWidths' | 'rowHeights') {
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

function sidesControl(bounds: LengthBounds) {
  return function SidesControl({
    value,
    onChange,
    onEditStart,
    onEditCancel,
    label,
    describedBy,
  }: ControlProps<Sides>) {
    const t = useTranslations('web.builder');
    const [pendingUnit, setPendingUnit] = useState(firstUnitOf(bounds));
    const unit = value?.top.unit ?? pendingUnit;
    // All four sides in one unit, rebuilt from the sides only, so nothing else in a stored value is written back.
    const inUnit = (side: (typeof SIDES)[number]): Length =>
      value ? convertLength(value[side], unit, bounds) : { value: 0, unit };
    const withSide = (side: (typeof SIDES)[number], length: Length): Sides => ({
      top: inUnit('top'),
      right: inUnit('right'),
      bottom: inUnit('bottom'),
      left: inUnit('left'),
      [side]: length,
    });
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2">
          {SIDES.map((side) => (
            <NumberInput
              key={side}
              label={t(`sides.${side}`)}
              value={value ? inUnit(side).value : undefined}
              range={bounds[unit] ?? [0, 0]}
              onCommit={(next) => onChange(withSide(side, { value: next, unit }))}
              onEditStart={onEditStart}
              onEditCancel={onEditCancel}
              describedBy={describedBy}
            />
          ))}
        </div>
        <UnitSelect
          unit={unit}
          bounds={bounds}
          label={label}
          describedBy={describedBy}
          onChange={(next) => {
            setPendingUnit(next);
            if (!value) return;
            onChange({
              top: convertLength(value.top, next, bounds),
              right: convertLength(value.right, next, bounds),
              bottom: convertLength(value.bottom, next, bounds),
              left: convertLength(value.left, next, bounds),
            });
          }}
        />
      </div>
    );
  };
}

/** Native radios: the arrow keys move between them, and the fieldset's legend names the group. */
function TextAlignControl({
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
          {t(`alignments.${align}`)}
        </label>
      ))}
    </div>
  );
}

function ColumnsControl({ value, onChange, labelledBy, describedBy }: ControlProps<number>) {
  const t = useTranslations('web.builder');
  const counts = Array.from(
    { length: GRID_COLUMNS.max - GRID_COLUMNS.min + 1 },
    (_, i) => GRID_COLUMNS.min + i,
  );
  return (
    <Select
      value={value === undefined ? '' : String(value)}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="h-9"
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {value === undefined ? (
        <option value="" disabled>
          {t('default')}
        </option>
      ) : null}
      {counts.map((count) => (
        <option key={count} value={count}>
          {t('columnsCount', { count })}
        </option>
      ))}
    </Select>
  );
}

const DISPLAY_KEYS = {
  none: 'none',
  block: 'block',
  flex: 'flex',
  grid: 'grid',
  inline: 'inline',
  'inline-block': 'inlineBlock',
} as const satisfies Record<(typeof DISPLAYS)[number], string>;

function DisplayControl({
  value,
  onChange,
  labelledBy,
  describedBy,
}: ControlProps<(typeof DISPLAYS)[number]>) {
  const t = useTranslations('web.builder');
  return (
    <Select
      value={value ?? ''}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="h-9"
      onChange={(event) => {
        const next = DISPLAYS.find((option) => option === event.target.value);
        if (next) onChange(next);
      }}
    >
      {value === undefined ? (
        <option value="" disabled>
          {t('default')}
        </option>
      ) : null}
      {DISPLAYS.map((display) => (
        <option key={display} value={display}>
          {t(`displays.${DISPLAY_KEYS[display]}`)}
        </option>
      ))}
    </Select>
  );
}

type Translate = ReturnType<typeof useTranslations<'web.builder'>>;

/** A keyword chosen from a list; `labelOf` names each option with its literal message key. */
function keywordControl<T extends string>(
  options: readonly T[],
  labelOf: (t: Translate, option: T) => string,
) {
  return function KeywordControl({ value, onChange, labelledBy, describedBy }: ControlProps<T>) {
    const t = useTranslations('web.builder');
    return (
      <Select
        value={value ?? ''}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="h-9"
        onChange={(event) => {
          const next = options.find((option) => option === event.target.value);
          if (next) onChange(next);
        }}
      >
        {value === undefined ? (
          <option value="" disabled>
            {t('default')}
          </option>
        ) : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {labelOf(t, option)}
          </option>
        ))}
      </Select>
    );
  };
}

/** CSS keywords have dashes, message keys do not. */
const FLEX_DIRECTION_KEYS = {
  row: 'row',
  'row-reverse': 'rowReverse',
  column: 'column',
  'column-reverse': 'columnReverse',
} as const satisfies Record<(typeof FLEX_DIRECTIONS)[number], string>;
const FLEX_WRAP_KEYS = {
  nowrap: 'nowrap',
  wrap: 'wrap',
  'wrap-reverse': 'wrapReverse',
} as const satisfies Record<(typeof FLEX_WRAPS)[number], string>;
const JUSTIFY_KEYS = {
  'flex-start': 'start',
  center: 'center',
  'flex-end': 'end',
  'space-between': 'between',
  'space-around': 'around',
  'space-evenly': 'evenly',
} as const satisfies Record<(typeof JUSTIFY_CONTENTS)[number], string>;
const ALIGN_KEYS = {
  stretch: 'stretch',
  'flex-start': 'start',
  center: 'center',
  'flex-end': 'end',
  baseline: 'baseline',
} as const satisfies Record<(typeof ALIGN_ITEMS)[number], string>;

/**
 * A theme colour, or one typed as HEX, `rgb()` or `hsl()` and stored as HEX. A colour that cannot be read is not
 * stored; leaving the field with it brings back the styles from before the edit.
 */
function ColorControl({
  value,
  onChange,
  onEditStart,
  onEditCancel,
  label,
  labelledBy,
  describedBy,
}: ControlProps<Color>) {
  const t = useTranslations('web.builder');
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const token = typeof value === 'object' ? value.token : '';
  const shown =
    value === undefined ? '' : typeof value === 'string' ? value : (colorHex(value) ?? '');
  const valid = draft === null || parseColorInput(draft) !== undefined;
  return (
    <div className="flex flex-col gap-2">
      <Select
        value={token}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="h-9"
        onChange={(event) => {
          const next = COLOR_TOKENS.find((option) => option === event.target.value);
          if (next) onChange({ token: next });
          // "Own colour" keeps the colour, now as its HEX, ready to be changed.
          else if (shown) onChange(shown.toLowerCase());
        }}
      >
        <option value="">{t('colorCustom')}</option>
        {COLOR_TOKENS.map((option) => (
          <option key={option} value={option}>
            {t(`colors.${option}`)}
          </option>
        ))}
      </Select>
      <div className="flex items-center gap-2">
        {/* The browser's colour picker: it shows the colour being edited and picks an opaque one. */}
        <input
          type="color"
          value={colorPickerValue(value)}
          aria-label={`${label}: ${t('colorPicker')}`}
          aria-describedby={describedBy}
          className="size-9 shrink-0 cursor-pointer rounded-sm border border-border-strong bg-surface p-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onChange={(event) => {
            setDraft(null);
            const hex = parseColorInput(event.target.value);
            if (hex) onChange(hex);
          }}
        />
        <Input
          value={draft ?? shown}
          invalid={!valid}
          aria-label={`${label}: ${t('colorInput')}`}
          aria-describedby={valid ? describedBy : `${describedBy} ${errorId}`}
          className="h-9"
          spellCheck={false}
          onFocus={onEditStart}
          onChange={(event) => {
            setDraft(event.target.value);
            const hex = parseColorInput(event.target.value);
            if (hex) onChange(hex);
          }}
          onBlur={() => {
            if (!valid) onEditCancel();
            setDraft(null);
          }}
        />
      </div>
      <FieldError id={errorId} message={valid ? null : t('colorInvalid')} />
    </div>
  );
}

const CONTROLS: { [P in PropertyName]: ComponentType<ControlProps<PropertyValue<P>>> } = {
  fontSize: lengthControl(FONT_SIZE_BOUNDS),
  textAlign: TextAlignControl,
  padding: sidesControl(PADDING_BOUNDS),
  gridColumns: ColumnsControl,
  color: ColorControl,
  backgroundColor: ColorControl,
  display: DisplayControl,
  flexDirection: keywordControl(FLEX_DIRECTIONS, (t, option) =>
    t(`flexDirections.${FLEX_DIRECTION_KEYS[option]}`),
  ),
  flexWrap: keywordControl(FLEX_WRAPS, (t, option) => t(`flexWraps.${FLEX_WRAP_KEYS[option]}`)),
  justifyContent: keywordControl(JUSTIFY_CONTENTS, (t, option) =>
    t(`justifyContents.${JUSTIFY_KEYS[option]}`),
  ),
  alignItems: keywordControl(ALIGN_ITEMS, (t, option) => t(`alignItems.${ALIGN_KEYS[option]}`)),
  gap: lengthControl(GAP_BOUNDS),
  columnWidths: partSizesControl('columnWidths'),
  rowHeights: partSizesControl('rowHeights'),
};

function PropertyField<P extends PropertyName>({
  property,
  styles,
  base,
  device,
  state,
  onChange,
}: {
  property: P;
  styles: Styles;
  base: Declarations;
  device: Device;
  state: State;
  onChange: (styles: Styles) => void;
}) {
  const t = useTranslations('web.builder');
  const legendId = useId();
  const noteId = useId();
  const before = useRef<Styles | null>(null);
  const resolved = resolveStyle(styles, device, state, property);
  const own = resolved?.device === device && resolved.state === state;
  const baseValue: PropertyValue<P> | undefined = base[property];
  const Control: ComponentType<ControlProps<PropertyValue<P>>> = CONTROLS[property];
  const label = t(`properties.${property as PropertyName}`);
  const origin = (from: { device: Device; state: State }) =>
    from.state === state
      ? t(`devices.${from.device}`)
      : `${t(`devices.${from.device}`)} · ${t(`states.${from.state}`)}`;
  return (
    <fieldset data-oe-field className="flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend id={legendId} className="mb-1 text-sm font-medium text-text-primary">
        {label}
      </legend>
      <p id={noteId} className="text-xs text-text-secondary">
        {resolved
          ? own
            ? t('ownValue')
            : t('inherited', { device: origin(resolved) })
          : baseValue === undefined
            ? t('notSet')
            : t('baseValue')}
      </p>
      <Control
        value={resolved?.value ?? baseValue}
        onChange={(next) => onChange(withStyle(styles, device, state, property, next))}
        onEditStart={() => {
          before.current = styles;
        }}
        onEditCancel={() => {
          if (before.current) onChange(before.current);
        }}
        label={label}
        labelledBy={legendId}
        describedBy={noteId}
      />
      {/* Stays in place while there is nothing to restore, so the keyboard focus is not lost. */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        aria-label={`${t('restore')}: ${label}`}
        aria-disabled={!own}
        onClick={() => {
          if (own) onChange(withoutStyle(styles, device, state, property));
        }}
      >
        {t('restore')}
      </Button>
      {property === 'display' && (resolved?.value ?? baseValue) === 'none' ? (
        <p className="text-xs text-warning-foreground">{t('hiddenWarning')}</p>
      ) : null}
    </fieldset>
  );
}

/**
 * A block's styles (PLAN 1.10, ADR 0020): one field per property, for the device the editor previews and the
 * state chosen above the fields. A value the block does not set shows its base look. Each field says where an
 * inherited value comes from; the block's text and background are checked for contrast (WCAG 1.4.3).
 */
export function StylesField({
  properties,
  base,
  value,
  onChange,
}: {
  properties: readonly PropertyName[];
  /** The block's base look (`BASE_LOOK`), as `builder.css` gives it. */
  base: Declarations;
  value: unknown;
  onChange: (styles: Styles) => void;
}) {
  const t = useTranslations('web.builder');
  const format = useFormatter();
  const device = useEditedDevice();
  const { state } = useEditedState();
  const styles = sanitizeStyles(value);
  const contrast = contrastOf(styles, device, state, base);
  return (
    <div className="flex flex-col gap-4">
      {properties
        .filter((property) => state === 'normal' || !NORMAL_ONLY_PROPERTIES.has(property))
        .map((property) => (
          <PropertyField
            key={property}
            property={property}
            styles={styles}
            base={base}
            device={device}
            state={state}
            onChange={onChange}
          />
        ))}
      <div aria-live="polite">
        {contrast !== undefined && contrast < 4.5 ? (
          <p className="text-sm text-danger-foreground">
            {t('lowContrast', { ratio: format.number(contrast, { maximumFractionDigits: 1 }) })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
