'use client';

import { ChevronRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useContext, useEffect, useId, useRef, type ComponentType } from 'react';
import type { Device, State } from '@openeduro/page-document/styles/devices';
import type { SidesOf } from '@openeduro/page-document/styles/grammars';
import { KEYWORD_PROPERTIES, type KeywordProperty } from '../keywords';
import {
  contrastOf,
  hidesFocus,
  resolveStyle,
  sanitizeStyles,
  withStyle,
  withoutStyle,
  type Declarations,
  type Styles,
} from '@openeduro/page-document/styles/model';
import {
  FLEX_BASIS_BOUNDS,
  FLEX_FACTOR_RANGE,
  FONT_SIZE_BOUNDS,
  GAP_BOUNDS,
  GRID_ROWS,
  GRID_SPAN,
  GROUP_PROPERTIES,
  INSET_BOUNDS,
  LETTER_SPACING_BOUNDS,
  NORMAL_ONLY_PROPERTIES,
  ORDER_RANGE,
  OUTLINE_OFFSET_BOUNDS,
  OUTLINE_WIDTH_BOUNDS,
  RADIUS_BOUNDS,
  SIZE_BOUNDS,
  STYLE_GROUPS,
  Z_INDEX_RANGE,
  type PropertyName,
  type PropertyValue,
  type StyleGroup,
} from '@openeduro/page-document/styles/properties';
import { SIDES, type Length } from '@openeduro/page-document/styles/values';
import { BoxModel } from './box-model';
import { FieldHeader, useStatus } from './field-header';
import {
  AspectRatioControl,
  ColorControl,
  ColumnsControl,
  FontWeightControl,
  LengthInput,
  LineHeightControl,
  TextAlignControl,
  cornersControl,
  gapControl,
  keywordControl,
  lengthControl,
  lengthOrControl,
  numberControl,
  partSizesControl,
} from './controls';
import { editProps, type ControlProps } from './inputs';
import {
  BoxShadowsControl,
  FilterControl,
  GradientControl,
  TextShadowsControl,
  TransformControl,
  TransitionsControl,
} from './list-controls';
import { blockPatch, setLivePatch, type LivePatch } from './live-styles';
import { useEditedDevice, useEditedState, usePanelState, usePuck } from './panel-state';
import { useBuilderText } from '../editor-fields';
import { EditorThemeContext } from '../theme-context';

/** The box model's properties: one drawing edits the three (`box-model.tsx`). */
const BOX_MODEL: ReadonlySet<PropertyName> = new Set(['margin', 'borderWidth', 'padding']);
type FieldProperty = Exclude<PropertyName, 'margin' | 'borderWidth' | 'padding'>;
type Controls = { [P in FieldProperty]: ComponentType<ControlProps<PropertyValue<P>>> };

/** The offsets of a positioned block, each a length or automatic. */
function InsetControl(props: ControlProps<SidesOf<Length | 'auto'>>) {
  const { value, onChange, label } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  return (
    <div className="flex flex-col gap-2">
      {SIDES.map((side) => (
        <LengthInput
          key={side}
          value={value?.[side] ?? 'auto'}
          bounds={INSET_BOUNDS}
          keywords={['auto']}
          label={`${label}: ${t(`sides.${side}`)}`}
          onChange={(next) => {
            const sides = value ?? { top: 'auto', right: 'auto', bottom: 'auto', left: 'auto' };
            if (next === 'auto' || typeof next === 'object') onChange({ ...sides, [side]: next });
          }}
          {...edit}
        />
      ))}
    </div>
  );
}

const keywords = Object.fromEntries(
  KEYWORD_PROPERTIES.map((property) => [property, keywordControl(property)]),
) as { [P in KeywordProperty]: ComponentType<ControlProps<PropertyValue<P>>> };

const CONTROLS: Controls = {
  ...keywords,
  gap: gapControl(GAP_BOUNDS),
  gridColumns: ColumnsControl,
  gridRows: numberControl([GRID_ROWS.min, GRID_ROWS.max], 1),
  flexGrow: numberControl(FLEX_FACTOR_RANGE),
  flexShrink: numberControl(FLEX_FACTOR_RANGE),
  flexBasis: lengthOrControl(FLEX_BASIS_BOUNDS, ['auto']),
  order: numberControl(ORDER_RANGE, 1),
  gridColumnSpan: numberControl([GRID_SPAN.min, GRID_SPAN.max], 1),
  gridRowSpan: numberControl([GRID_SPAN.min, GRID_SPAN.max], 1),
  width: lengthOrControl(SIZE_BOUNDS, ['auto']),
  height: lengthOrControl(SIZE_BOUNDS, ['auto']),
  minWidth: lengthOrControl(SIZE_BOUNDS, ['auto']),
  maxWidth: lengthOrControl(SIZE_BOUNDS, ['none']),
  minHeight: lengthOrControl(SIZE_BOUNDS, ['auto']),
  maxHeight: lengthOrControl(SIZE_BOUNDS, ['none']),
  aspectRatio: AspectRatioControl,
  inset: InsetControl,
  zIndex: numberControl(Z_INDEX_RANGE, 1),
  fontSize: lengthControl(FONT_SIZE_BOUNDS),
  fontWeight: FontWeightControl,
  lineHeight: LineHeightControl,
  letterSpacing: lengthControl(LETTER_SPACING_BOUNDS),
  textAlign: TextAlignControl,
  textDecorationColor: ColorControl,
  color: ColorControl,
  backgroundColor: ColorControl,
  backgroundGradient: GradientControl,
  borderColor: ColorControl,
  borderRadius: cornersControl(RADIUS_BOUNDS),
  outlineWidth: lengthControl(OUTLINE_WIDTH_BOUNDS),
  outlineColor: ColorControl,
  outlineOffset: lengthControl(OUTLINE_OFFSET_BOUNDS),
  opacity: numberControl([0, 1]),
  boxShadow: BoxShadowsControl,
  textShadow: TextShadowsControl,
  filter: FilterControl,
  backdropFilter: FilterControl,
  transform: TransformControl,
  transition: TransitionsControl,
  columnWidths: partSizesControl('columnWidths'),
  rowHeights: partSizesControl('rowHeights'),
};

interface FieldContext {
  /** How the preview shows these styles while a value still moves (a colour being picked). */
  preview: ((styles: Styles) => LivePatch) | undefined;
  styles: Styles;
  base: Declarations;
  device: Device;
  state: State;
  onChange: (styles: Styles) => void;
}

function PropertyField<P extends FieldProperty>({
  property,
  preview,
  styles,
  base,
  device,
  state,
  onChange,
}: FieldContext & { property: P }) {
  const t = useBuilderText();
  const labelId = useId();
  const noteId = useId();
  const statusOf = useStatus();
  const before = useRef<Styles | null>(null);
  const resolved = resolveStyle(styles, device, state, property);
  const baseValue: PropertyValue<P> | undefined = base[property];
  const status = statusOf(resolved, device, state, baseValue !== undefined);
  const Control: ComponentType<ControlProps<PropertyValue<P>>> = CONTROLS[property];
  const label = t(`properties.${property as PropertyName}`);
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      data-oe-field
      className="flex min-w-0 flex-col gap-2"
    >
      <FieldHeader
        labelId={labelId}
        label={label}
        noteId={noteId}
        status={status}
        onRestore={() => onChange(withoutStyle(styles, device, state, property))}
      />
      <Control
        value={resolved?.value ?? baseValue}
        onChange={(next) => {
          onChange(withStyle(styles, device, state, property, next));
          setLivePatch(null);
        }}
        onLiveChange={(next) => {
          if (preview) setLivePatch(preview(withStyle(styles, device, state, property, next)));
        }}
        onEditStart={() => {
          before.current = styles;
        }}
        onEditCancel={() => {
          if (before.current) onChange(before.current);
        }}
        label={label}
        labelledBy={labelId}
        describedBy={noteId}
      />
      {property === 'display' && (resolved?.value ?? baseValue) === 'none' ? (
        <p className="text-xs text-warning-foreground">{t('hiddenWarning')}</p>
      ) : null}
    </div>
  );
}

/** A group of properties behind a disclosure button, with the number of values the block sets here. */
function GroupSection({
  group,
  properties,
  context,
}: {
  group: StyleGroup;
  properties: readonly PropertyName[];
  context: FieldContext;
}) {
  const t = useTranslations('web.builder');
  const { openGroups, toggleGroup } = usePanelState();
  const panelId = useId();
  const open = openGroups.has(group);
  const { styles, device, state } = context;
  const set = properties.filter(
    (property) => styles[device]?.[state]?.[property] !== undefined,
  ).length;
  const fields = properties.filter(
    (property): property is FieldProperty => !BOX_MODEL.has(property),
  );
  return (
    <section className="border-t border-border">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          className="group flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm font-medium text-text-primary hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onClick={() => toggleGroup(group)}
        >
          <ChevronRight
            aria-hidden="true"
            size={16}
            className="shrink-0 text-text-secondary transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
          />
          <span className="flex-1">{t(`groups.${group}`)}</span>
          {set > 0 ? (
            <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground tabular-nums">
              <span className="sr-only">{t('groupSummary', { count: set })}</span>
              <span aria-hidden="true">{set}</span>
            </span>
          ) : null}
        </button>
      </h3>
      <div id={panelId} hidden={!open} className="flex flex-col gap-5 px-4 pt-1 pb-5">
        {open ? (
          <>
            {properties.some((property) => BOX_MODEL.has(property)) ? (
              <BoxModel {...context} />
            ) : null}
            {fields.map((property) => (
              <PropertyField key={property} property={property} {...context} />
            ))}
          </>
        ) : null}
      </div>
    </section>
  );
}

/**
 * A block's styles (PLAN 1.10, ADR 0020 and 0024): the groups of properties the block offers, each field for the
 * device the editor previews and the state chosen above. A value the block does not set shows its base look. Each
 * field says where an inherited value comes from; the text's contrast and a hidden keyboard focus are warned about
 * (WCAG 1.4.3, 2.4.7).
 */
export function StylesField({
  properties,
  base,
  value,
  onChange,
  preview,
}: {
  /** How the preview shows the styles while a value moves; by default, as the selected block's. */
  preview?: (styles: Styles) => LivePatch;
  properties: readonly PropertyName[];
  /** The block's base look (`BASE_LOOK`), as `builder.css` gives it. */
  base: Declarations;
  value: unknown;
  onChange: (styles: Styles) => void;
}) {
  const t = useTranslations('web.builder');
  const format = useFormatter();
  const device = useEditedDevice();
  const { state, states } = useEditedState();
  const styles = sanitizeStyles(value);
  const offered = new Set(
    properties.filter((property) => state === 'normal' || !NORMAL_ONLY_PROPERTIES.has(property)),
  );
  const theme = useContext(EditorThemeContext);
  const contrast = contrastOf(styles, device, state, base, theme ? [theme.colors] : undefined);
  const id = usePuck((puck) => {
    const selected = puck.selectedItem?.props.id;
    return typeof selected === 'string' ? selected : undefined;
  });
  // A value left moving (another block selected, the panel closed) is not previewed any more.
  useEffect(() => () => setLivePatch(null), [id]);
  const context: FieldContext = {
    preview: preview ?? (id ? (next) => blockPatch(id, { styles: next }) : undefined),
    styles,
    base,
    device,
    state,
    onChange,
  };
  return (
    // Keyed by the block: a field's draft or chosen unit never carries over to another block.
    <div key={id ?? 'none'} className="-mx-4 flex flex-col border-b border-border">
      {STYLE_GROUPS.map((group) => {
        const shown = GROUP_PROPERTIES[group].filter((property) => offered.has(property));
        return shown.length > 0 ? (
          <GroupSection key={group} group={group} properties={shown} context={context} />
        ) : null;
      })}
      <div aria-live="polite" className="flex flex-col gap-2 px-4 has-[p]:py-3">
        {contrast !== undefined && contrast < 4.5 ? (
          <p className="text-sm text-danger-foreground">
            {t('lowContrast', { ratio: format.number(contrast, { maximumFractionDigits: 1 }) })}
          </p>
        ) : null}
        {states.includes('focus') && hidesFocus(styles, device) ? (
          <p className="text-sm text-danger-foreground">{t('focusHidden')}</p>
        ) : null}
      </div>
    </div>
  );
}
