'use client';

import { Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, type ReactNode } from 'react';
import {
  EASINGS,
  FILTER_FUNCTIONS,
  FILTER_NAMES,
  GRADIENT_KINDS,
  GRADIENT_STOPS,
  MAX_SHADOWS,
  MAX_TRANSITIONS,
  ROTATE_RANGE,
  SCALE_RANGE,
  SHADOW_BLUR_BOUNDS,
  SHADOW_OFFSET_BOUNDS,
  SKEW_RANGE,
  TIME_RANGE,
  TRANSITION_PROPERTIES,
  TRANSLATE_BOUNDS,
  type Filter,
  type Gradient,
  type Shadow,
  type TextShadow,
  type Transform,
  type Transition,
} from '../../../../lib/page-styles/grammars';
import { optionKey } from '../../../../lib/page-styles/keywords';
import type { Color, Length, LengthBounds } from '../../../../lib/page-styles/values';
import { Choice, ColorControl, LengthInput } from './controls';
import { NumberInput, editProps, type ControlProps, type EditProps } from './inputs';

const rangeOf = (bounds: LengthBounds): readonly [number, number] => bounds.px ?? [0, 0];
const px = (value: number): Length => ({ value, unit: 'px' });

const without = <T extends object>(record: T, key: keyof T): T =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key)) as T;

/** One item of a list (a shadow, a transition, a gradient colour): its fields under its name, and its removal. */
function ListItem({
  title,
  removeLabel,
  onRemove,
  children,
}: {
  title: string;
  removeLabel: string;
  onRemove?: () => void;
  children: (legendId: string) => ReactNode;
}) {
  const legendId = useId();
  return (
    <li>
      <fieldset className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3">
        <legend id={legendId} className="px-1 text-xs font-medium text-text-primary">
          {title}
        </legend>
        {children(legendId)}
        {onRemove ? (
          <Button type="button" variant="ghost" size="sm" className="self-start" onClick={onRemove}>
            {removeLabel}
          </Button>
        ) : null}
      </fieldset>
    </li>
  );
}

/** A colour inside a list item, named after the item. */
function ItemColor({
  value,
  label,
  labelledBy,
  onChange,
  onLiveChange,
  ...edit
}: EditProps & {
  value: Color;
  label: string;
  labelledBy: string;
  onChange: (color: Color) => void;
  /** The whole list with this colour, previewed while it is being picked. */
  onLiveChange: ((color: Color) => void) | undefined;
}) {
  return (
    <ColorControl
      value={value}
      onChange={onChange}
      {...(onLiveChange ? { onLiveChange } : {})}
      label={label}
      labelledBy={labelledBy}
      {...edit}
    />
  );
}

const pixels = (
  value: Length,
  label: string,
  bounds: LengthBounds,
  onCommit: (length: Length) => void,
  edit: EditProps,
) => (
  <NumberInput
    label={label}
    value={value.value}
    range={rangeOf(bounds)}
    onCommit={(next) => onCommit(px(next))}
    {...edit}
  />
);

/** A box shadow's spread and `inset`; a text shadow has neither. */
const spreadOf = (shadow: TextShadow) => (shadow as Partial<Shadow>).spread;
const insetOf = (shadow: TextShadow) => (shadow as Partial<Shadow>).inset;

/** Box shadows (`inset` included) or text shadows: up to four, each with its offsets, blur and colour. */
function shadowsControl<T extends TextShadow>(fresh: T) {
  return function ShadowsControl(props: ControlProps<T[]>) {
    const { value, onChange, onLiveChange, label } = props;
    const edit = editProps(props);
    const t = useTranslations('web.builder');
    const shadows = value ?? [];
    const withShadow = (index: number, shadow: T) =>
      shadows.map((current, position) => (position === index ? shadow : current));
    const set = (index: number, shadow: T) => onChange(withShadow(index, shadow));
    const add = useRef<HTMLButtonElement>(null);
    return (
      <div className="flex flex-col gap-2">
        {shadows.length === 0 ? (
          <p className="text-xs text-text-secondary">{t('shadows.none')}</p>
        ) : null}
        <ol className="flex flex-col gap-2">
          {shadows.map((shadow, index) => {
            const number = index + 1;
            return (
              <ListItem
                key={index}
                title={t('shadows.item', { number })}
                removeLabel={t('shadows.remove', { number })}
                onRemove={() => {
                  onChange(shadows.filter((_, position) => position !== index));
                  // The removed item had the focus: it goes to "Add".
                  requestAnimationFrame(() => add.current?.focus());
                }}
              >
                {(legendId) => (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {pixels(
                        shadow.x,
                        t('shadows.x'),
                        SHADOW_OFFSET_BOUNDS,
                        (x) => set(index, { ...shadow, x }),
                        edit,
                      )}
                      {pixels(
                        shadow.y,
                        t('shadows.y'),
                        SHADOW_OFFSET_BOUNDS,
                        (y) => set(index, { ...shadow, y }),
                        edit,
                      )}
                      {pixels(
                        shadow.blur,
                        t('shadows.blur'),
                        SHADOW_BLUR_BOUNDS,
                        (blur) => set(index, { ...shadow, blur }),
                        edit,
                      )}
                      {spreadOf(shadow) === undefined
                        ? null
                        : pixels(
                            spreadOf(shadow) ?? px(0),
                            t('shadows.spread'),
                            SHADOW_OFFSET_BOUNDS,
                            (spread) => set(index, { ...shadow, spread }),
                            edit,
                          )}
                    </div>
                    <ItemColor
                      value={shadow.color}
                      label={`${t('shadows.item', { number })}: ${t('shadows.color')}`}
                      labelledBy={legendId}
                      onChange={(color) => set(index, { ...shadow, color })}
                      onLiveChange={
                        onLiveChange &&
                        ((color) => onLiveChange(withShadow(index, { ...shadow, color })))
                      }
                      {...edit}
                    />
                    {insetOf(shadow) === undefined ? null : (
                      <label className="flex items-center gap-2 text-sm text-text-primary">
                        <input
                          type="checkbox"
                          checked={insetOf(shadow) ?? false}
                          onChange={(event) =>
                            set(index, { ...shadow, inset: event.target.checked })
                          }
                        />
                        {t('shadows.inset')}
                      </label>
                    )}
                  </>
                )}
              </ListItem>
            );
          })}
        </ol>
        <Button
          ref={add}
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          aria-label={`${label}: ${t('shadows.add')}`}
          aria-disabled={shadows.length >= MAX_SHADOWS}
          onClick={() => {
            if (shadows.length < MAX_SHADOWS) onChange([...shadows, fresh]);
          }}
        >
          {t('shadows.add')}
        </Button>
      </div>
    );
  };
}

export const BoxShadowsControl = shadowsControl<Shadow>({
  x: px(0),
  y: px(4),
  blur: px(12),
  spread: px(0),
  color: '#0f172a33',
  inset: false,
});
export const TextShadowsControl = shadowsControl<TextShadow>({
  x: px(0),
  y: px(1),
  blur: px(2),
  color: '#0f172a66',
});

/** The filter functions, each set by typing its value; an emptied field takes the function away. */
export function FilterControl(props: ControlProps<Filter>) {
  const { value, onChange } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const filter = value ?? {};
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-secondary">{t('filters.hint')}</p>
      <div className="grid grid-cols-2 gap-2">
        {FILTER_NAMES.map((name) => (
          <NumberInput
            key={name}
            label={t(`filters.${name}`)}
            value={filter[name]}
            range={FILTER_FUNCTIONS[name].range}
            onCommit={(next) => onChange({ ...filter, [name]: next })}
            onClear={() => onChange(without(filter, name))}
            {...edit}
          />
        ))}
      </div>
    </div>
  );
}

const NUMBER_TRANSFORMS = [
  ['rotate', ROTATE_RANGE],
  ['scaleX', SCALE_RANGE],
  ['scaleY', SCALE_RANGE],
  ['skewX', SKEW_RANGE],
  ['skewY', SKEW_RANGE],
] as const;

/** The transform functions, each set by typing its value; an emptied field takes the function away. */
export function TransformControl(props: ControlProps<Transform>) {
  const { value, onChange } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const transform = value ?? {};
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-secondary">{t('transforms.hint')}</p>
      {(['translateX', 'translateY'] as const).map((name) => (
        <LengthInput
          key={name}
          value={transform[name]}
          bounds={TRANSLATE_BOUNDS}
          label={t(`transforms.${name}`)}
          onChange={(next) => {
            if (typeof next === 'object') onChange({ ...transform, [name]: next });
          }}
          onClear={() => onChange(without(transform, name))}
          {...edit}
        />
      ))}
      <div className="grid grid-cols-2 gap-2">
        {NUMBER_TRANSFORMS.map(([name, range]) => (
          <NumberInput
            key={name}
            label={t(`transforms.${name}`)}
            value={transform[name]}
            range={range}
            onCommit={(next) => onChange({ ...transform, [name]: next })}
            onClear={() => onChange(without(transform, name))}
            {...edit}
          />
        ))}
      </div>
    </div>
  );
}

const FRESH_TRANSITION: Transition = { property: 'all', duration: 200, easing: 'ease', delay: 0 };

/** Up to four transitions: what changes, for how long, how and after what delay. */
export function TransitionsControl(props: ControlProps<Transition[]>) {
  const { value, onChange, label } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const transitions = value ?? [];
  const set = (index: number, transition: Transition) =>
    onChange(transitions.map((current, position) => (position === index ? transition : current)));
  const add = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-text-secondary">{t('transitions.reducedMotion')}</p>
      {transitions.length === 0 ? (
        <p className="text-xs text-text-secondary">{t('transitions.none')}</p>
      ) : null}
      <ol className="flex flex-col gap-2">
        {transitions.map((transition, index) => {
          const number = index + 1;
          const item = t('transitions.item', { number });
          return (
            <ListItem
              key={index}
              title={item}
              removeLabel={t('transitions.remove', { number })}
              onRemove={() => {
                onChange(transitions.filter((_, position) => position !== index));
                requestAnimationFrame(() => add.current?.focus());
              }}
            >
              {() => (
                <div className="grid grid-cols-2 gap-2">
                  <Choice
                    value={transition.property}
                    options={TRANSITION_PROPERTIES}
                    labelOf={(property) =>
                      t(`transitions.properties.${optionKey(property) as 'all'}`)
                    }
                    label={`${item}: ${t('transitions.property')}`}
                    describedBy={edit.describedBy}
                    onChange={(property) => set(index, { ...transition, property })}
                  />
                  <Choice
                    value={transition.easing}
                    options={EASINGS}
                    labelOf={(easing) => t(`transitions.easings.${optionKey(easing) as 'ease'}`)}
                    label={`${item}: ${t('transitions.easing')}`}
                    describedBy={edit.describedBy}
                    onChange={(easing) => set(index, { ...transition, easing })}
                  />
                  <NumberInput
                    label={t('transitions.duration')}
                    value={transition.duration}
                    range={TIME_RANGE}
                    step={1}
                    onCommit={(duration) => set(index, { ...transition, duration })}
                    {...edit}
                  />
                  <NumberInput
                    label={t('transitions.delay')}
                    value={transition.delay}
                    range={TIME_RANGE}
                    step={1}
                    onCommit={(delay) => set(index, { ...transition, delay })}
                    {...edit}
                  />
                </div>
              )}
            </ListItem>
          );
        })}
      </ol>
      <Button
        ref={add}
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        aria-label={`${label}: ${t('transitions.add')}`}
        aria-disabled={transitions.length >= MAX_TRANSITIONS}
        onClick={() => {
          if (transitions.length < MAX_TRANSITIONS) onChange([...transitions, FRESH_TRANSITION]);
        }}
      >
        {t('transitions.add')}
      </Button>
    </div>
  );
}

const FRESH_GRADIENT: Gradient = {
  kind: 'linear',
  angle: 180,
  stops: [
    { color: '#ffffff', position: 0 },
    { color: { token: 'primary' }, position: 100 },
  ],
};
const ANGLE_RANGE = [0, 360] as const;
const POSITION_RANGE = [0, 100] as const;

/** A linear or radial gradient of two to five colours; "Restore" takes it away. */
export function GradientControl(props: ControlProps<Gradient>) {
  const { value, onChange, onLiveChange, label } = props;
  const edit = editProps(props);
  const t = useTranslations('web.builder');
  const add = useRef<HTMLButtonElement>(null);
  if (!value) {
    return (
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        aria-label={`${label}: ${t('gradient.add')}`}
        aria-describedby={edit.describedBy}
        onClick={() => onChange(FRESH_GRADIENT)}
      >
        {t('gradient.add')}
      </Button>
    );
  }
  const withStop = (index: number, stop: Gradient['stops'][number]): Gradient => ({
    ...value,
    stops: value.stops.map((current, position) => (position === index ? stop : current)),
  });
  const setStop = (index: number, stop: Gradient['stops'][number]) =>
    onChange(withStop(index, stop));
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Choice
          value={value.kind}
          options={GRADIENT_KINDS}
          labelOf={(kind) => t(`gradient.kinds.${kind}`)}
          label={t('gradient.kind')}
          describedBy={edit.describedBy}
          onChange={(kind) => onChange({ ...value, kind })}
        />
        {value.kind === 'linear' ? (
          <NumberInput
            label={t('gradient.angle')}
            value={value.angle}
            range={ANGLE_RANGE}
            onCommit={(angle) => onChange({ ...value, angle })}
            {...edit}
          />
        ) : null}
      </div>
      <ol className="flex flex-col gap-2">
        {value.stops.map((stop, index) => {
          const number = index + 1;
          return (
            <ListItem
              key={index}
              title={t('gradient.stop', { number })}
              removeLabel={t('gradient.removeStop', { number })}
              {...(value.stops.length > GRADIENT_STOPS.min
                ? {
                    onRemove: () => {
                      onChange({
                        ...value,
                        stops: value.stops.filter((_, position) => position !== index),
                      });
                      requestAnimationFrame(() => add.current?.focus());
                    },
                  }
                : {})}
            >
              {(legendId) => (
                <>
                  <ItemColor
                    value={stop.color}
                    label={t('gradient.stop', { number })}
                    labelledBy={legendId}
                    onChange={(color) => setStop(index, { ...stop, color })}
                    onLiveChange={
                      onLiveChange && ((color) => onLiveChange(withStop(index, { ...stop, color })))
                    }
                    {...edit}
                  />
                  <NumberInput
                    label={t('gradient.position', { number })}
                    value={stop.position}
                    range={POSITION_RANGE}
                    onCommit={(position) => setStop(index, { ...stop, position })}
                    {...edit}
                  />
                </>
              )}
            </ListItem>
          );
        })}
      </ol>
      <Button
        ref={add}
        type="button"
        variant="secondary"
        size="sm"
        className="self-start"
        aria-label={`${label}: ${t('gradient.addStop')}`}
        aria-disabled={value.stops.length >= GRADIENT_STOPS.max}
        onClick={() => {
          if (value.stops.length < GRADIENT_STOPS.max) {
            onChange({ ...value, stops: [...value.stops, { color: '#000000', position: 100 }] });
          }
        }}
      >
        {t('gradient.addStop')}
      </Button>
    </div>
  );
}
