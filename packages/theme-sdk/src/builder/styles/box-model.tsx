'use client';

import { cn } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { Device, State } from '@openeduro/page-document/styles/devices';
import {
  lengthText,
  parseLengthText,
  stepLength,
  type SidesOf,
} from '@openeduro/page-document/styles/grammars';
import {
  resolveStyle,
  withStyle,
  withoutStyle,
  type Declarations,
  type Styles,
} from '@openeduro/page-document/styles/model';
import {
  BORDER_WIDTH_BOUNDS,
  MARGIN_BOUNDS,
  PADDING_BOUNDS,
} from '@openeduro/page-document/styles/properties';
import { SIDES, type Length, type LengthBounds } from '@openeduro/page-document/styles/values';
import { RestoreButton, StatusNote, useStatus } from './field-header';
import { FieldError } from './inputs';
import { usePuck } from './panel-state';

type Layer = 'margin' | 'borderWidth' | 'padding';
type Side = (typeof SIDES)[number];
type SideValue = Length | 'auto';

const LAYERS: Record<
  Layer,
  { bounds: LengthBounds; keywords: readonly 'auto'[]; message: 'margin' | 'border' | 'padding' }
> = {
  margin: { bounds: MARGIN_BOUNDS, keywords: ['auto'], message: 'margin' },
  borderWidth: { bounds: BORDER_WIDTH_BOUNDS, keywords: [], message: 'border' },
  padding: { bounds: PADDING_BOUNDS, keywords: [], message: 'padding' },
};

/** The box the preview shows, in pixels, as the browser computed it. */
interface PreviewBox {
  margin: SidesOf<number>;
  borderWidth: SidesOf<number>;
  padding: SidesOf<number>;
  width: number;
  height: number;
}

function measure(element: Element, view: Window): PreviewBox {
  const style = view.getComputedStyle(element);
  const sides = (prefix: string, suffix = '') =>
    Object.fromEntries(
      SIDES.map((side) => [
        side,
        Number.parseFloat(style.getPropertyValue(`${prefix}-${side}${suffix}`)) || 0,
      ]),
    ) as unknown as SidesOf<number>;
  const margin = sides('margin');
  const borderWidth = sides('border', '-width');
  const padding = sides('padding');
  // The element's layout size without transforms, as the developer tools give it: the content box.
  const outer = element as Element & { offsetWidth?: number; offsetHeight?: number };
  const width =
    (outer.offsetWidth ?? 0) - borderWidth.left - borderWidth.right - padding.left - padding.right;
  const height =
    (outer.offsetHeight ?? 0) - borderWidth.top - borderWidth.bottom - padding.top - padding.bottom;
  return { margin, borderWidth, padding, width: Math.max(0, width), height: Math.max(0, height) };
}

/** The selected block's box in the preview, measured again after every change of the page or the device. */
function usePreviewBox(): PreviewBox | undefined {
  const id = usePuck((puck) => puck.selectedItem?.props.id);
  const data = usePuck((puck) => puck.appState.data);
  const width = usePuck((puck) => puck.appState.ui.viewports.current.width);
  const [box, setBox] = useState<PreviewBox>();
  useLayoutEffect(() => {
    // The preview is a same-origin iframe: its window gives the computed styles and its own observer.
    const frame = document.getElementById('preview-frame') as HTMLIFrameElement | null;
    const view = frame?.contentWindow as (Window & typeof globalThis) | null | undefined;
    const element =
      typeof id === 'string'
        ? frame?.contentDocument?.querySelector(`[data-oe-id="${CSS.escape(id)}"]`)
        : null;
    if (!view || !element) {
      setBox(undefined);
      return undefined;
    }
    let last = '';
    const update = () => {
      const next = measure(element, view);
      const key = JSON.stringify(next);
      if (key !== last) {
        last = key;
        setBox(next);
      }
    };
    update();
    const frameId = view.requestAnimationFrame(update);
    const observer = new view.ResizeObserver(update);
    observer.observe(element);
    return () => {
      view.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [id, data, width]);
  return box;
}

const round = (value: number) => String(Math.round(value * 10) / 10);

function SideInput({
  value,
  computed,
  label,
  layer,
  onCommit,
  onEditStart,
  onEditCancel,
  onValidity,
  describedBy,
  errorId,
}: {
  value: SideValue | undefined;
  computed: number | undefined;
  label: string;
  layer: Layer;
  onCommit: (value: SideValue) => void;
  onEditStart: () => void;
  onEditCancel: () => void;
  /** Whether the typed text can be used; the box model shows one error for its sides. */
  onValidity: (valid: boolean) => void;
  describedBy: string;
  errorId: string;
}) {
  const { bounds, keywords } = LAYERS[layer];
  const [draft, setDraft] = useState<string | null>(null);
  const valid = draft === null || parseLengthText(draft, bounds, keywords) !== undefined;
  const leave = () => {
    setDraft(null);
    onValidity(true);
  };
  const step = (event: KeyboardEvent<HTMLInputElement>) => {
    const delta = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1);
    const start: Length =
      typeof value === 'object' ? value : { value: computed ?? 0, unit: bounds.px ? 'px' : 'rem' };
    event.preventDefault();
    leave();
    onCommit(stepLength(start, delta, bounds));
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      spellCheck={false}
      aria-label={label}
      aria-invalid={!valid || undefined}
      aria-describedby={valid ? describedBy : `${describedBy} ${errorId}`}
      placeholder={computed === undefined ? '' : round(computed)}
      value={draft ?? (value === undefined ? '' : lengthText(value))}
      className={cn(
        'h-6 w-full min-w-0 rounded-sm border border-transparent bg-transparent px-0.5 text-center text-[0.6875rem] text-text-primary tabular-nums',
        'placeholder:text-text-secondary hover:border-control-border focus:w-14 focus:bg-surface focus-visible:border-control-border focus-visible:outline-2 focus-visible:outline-ring',
        !valid && 'border-danger bg-surface',
      )}
      onFocus={(event) => {
        onEditStart();
        event.currentTarget.select();
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = parseLengthText(event.target.value, bounds, keywords);
        onValidity(next !== undefined);
        if (next !== undefined) onCommit(next);
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') step(event);
        else if (event.key === 'Enter') {
          // Enter on a value that cannot be used brings back the one from before, as leaving the side does.
          if (!valid) onEditCancel();
          leave();
        } else if (event.key === 'Escape') {
          // Escape brings back the value from before the edit and keeps the focus here.
          event.stopPropagation();
          onEditCancel();
          leave();
        }
      }}
      onBlur={() => {
        if (!valid) onEditCancel();
        leave();
      }}
    />
  );
}

/** The layers' colours, after the browser's developer tools, from the theme's tokens. */
const LAYER_LOOK: Record<Layer, string> = {
  margin: 'border border-dashed border-border-strong bg-warning-background',
  borderWidth: 'border-2 border-text-primary bg-accent',
  padding: 'border border-dashed border-border-strong bg-success-background',
};
const SWATCH: Record<Layer, string> = {
  margin: 'border-border-strong bg-warning-background',
  borderWidth: 'border-text-primary bg-accent',
  padding: 'border-border-strong bg-success-background',
};

/**
 * The box model as the browser's developer tools draw it (the developer's request in B3): the margin around the
 * border around the padding around the content, each side's value on its edge, typed or stepped with the arrow
 * keys. A side not set shows the preview's value in grey. Each layer is one property of the block's styles, on the
 * edited device and state, with its status and "Restore" under the drawing.
 */
export function BoxModel({
  styles,
  base,
  device,
  state,
  onChange,
}: {
  styles: Styles;
  base: Declarations;
  device: Device;
  state: State;
  onChange: (styles: Styles) => void;
}) {
  const t = useTranslations('web.builder');
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const box = usePreviewBox();
  const statusOf = useStatus();
  const before = useRef<Styles | null>(null);
  const [invalid, setInvalid] = useState<Layer | null>(null);
  const resolved = (layer: Layer) => resolveStyle(styles, device, state, layer);
  const valueOf = (layer: Layer): SidesOf<SideValue> | undefined =>
    resolved(layer)?.value ?? base[layer];
  const setSide = (layer: Layer, side: Side, next: SideValue) => {
    const current = valueOf(layer);
    const zero: Length = { value: 0, unit: 'px' };
    const sides = Object.fromEntries(
      SIDES.map((name) => [name, current?.[name] ?? zero]),
    ) as unknown as SidesOf<SideValue>;
    const value = { ...sides, [side]: next };
    if (layer === 'margin') onChange(withStyle(styles, device, state, 'margin', value));
    // Only a margin may be automatic: the other layers' sides are lengths.
    else if (SIDES.every((name) => typeof value[name] === 'object')) {
      onChange(withStyle(styles, device, state, layer, value as SidesOf<Length>));
    }
  };
  const edit = {
    onEditStart: () => {
      before.current = styles;
    },
    onEditCancel: () => {
      if (before.current) onChange(before.current);
    },
  };
  const ring = (layer: Layer, inner: ReactNode) => {
    const value = valueOf(layer);
    const label = t(`properties.${layer}`);
    const sideInput = (side: Side) => (
      <SideInput
        value={value?.[side]}
        computed={box?.[layer][side]}
        label={t('boxModel.side', { layer: label, side: t(`sides.${side}`) })}
        layer={layer}
        onCommit={(next) => setSide(layer, side, next)}
        onValidity={(valid) => setInvalid(valid ? null : layer)}
        describedBy={`${hintId} ${id}-${layer}`}
        errorId={errorId}
        {...edit}
      />
    );
    return (
      <div
        className={cn(
          'relative grid grid-cols-[2rem_minmax(0,1fr)_2rem] items-center justify-items-center rounded-sm px-0.5 pt-3.5 pb-0.5 @max-[16rem]:grid-cols-[1.5rem_minmax(0,1fr)_1.5rem]',
          LAYER_LOOK[layer],
        )}
      >
        <span
          aria-hidden="true"
          className="absolute top-0.5 left-1 text-[0.625rem] leading-none text-text-secondary"
        >
          {t(`boxModel.layers.${LAYERS[layer].message}`)}
        </span>
        <span className="col-start-2 row-start-1 w-8">{sideInput('top')}</span>
        <span className="col-start-1 row-start-2 w-full">{sideInput('left')}</span>
        <span className="col-start-2 row-start-2 w-full min-w-0">{inner}</span>
        <span className="col-start-3 row-start-2 w-full">{sideInput('right')}</span>
        <span className="col-start-2 row-start-3 w-8">{sideInput('bottom')}</span>
      </div>
    );
  };
  const content = (
    <div className="flex h-7 items-center justify-center overflow-hidden rounded-sm border border-border-strong bg-info-background px-1 text-[0.6875rem] text-ellipsis whitespace-nowrap @max-[16rem]:text-[0.625rem] text-text-primary tabular-nums">
      <span className="sr-only">{t('boxModel.content')}: </span>
      {box
        ? t('boxModel.size', { width: round(box.width), height: round(box.height) })
        : t('boxModel.unknownSize')}
    </div>
  );
  const borderStyle = resolveStyle(styles, device, state, 'borderStyle')?.value ?? base.borderStyle;
  return (
    <fieldset data-oe-field className="@container flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="sr-only">{t('boxModel.label')}</legend>
      <p id={hintId} className="text-xs text-text-secondary">
        {t('boxModel.hint')}
      </p>
      {ring('margin', ring('borderWidth', ring('padding', content)))}
      <FieldError
        id={errorId}
        message={
          invalid
            ? t('boxModel.invalid', { auto: LAYERS[invalid].keywords.length > 0 ? 'yes' : 'no' })
            : null
        }
      />
      <ul className="flex flex-col">
        {(Object.keys(LAYERS) as Layer[]).map((layer) => {
          const label = t(`properties.${layer}`);
          const status = statusOf(resolved(layer), device, state, base[layer] !== undefined);
          return (
            <li key={layer} className="flex min-h-7 items-center gap-2">
              <span
                aria-hidden="true"
                className={cn('size-3 shrink-0 rounded-sm border', SWATCH[layer])}
              />
              <span className="min-w-0 flex-1 text-xs text-text-primary">{label}</span>
              <StatusNote id={`${id}-${layer}`} status={status} />
              <RestoreButton
                label={label}
                own={status.own}
                onRestore={() => onChange(withoutStyle(styles, device, state, layer))}
              />
            </li>
          );
        })}
      </ul>
      {valueOf('borderWidth') && (borderStyle === undefined || borderStyle === 'none') ? (
        <p className="text-xs text-text-secondary">{t('boxModel.borderNeedsStyle')}</p>
      ) : null}
    </fieldset>
  );
}
