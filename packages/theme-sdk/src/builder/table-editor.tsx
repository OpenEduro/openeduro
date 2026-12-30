'use client';

import { createUsePuck, registerOverlayPortal, useGetPuck } from '@puckeditor/core';
import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { TABLE_LIMITS, tableData } from '@openeduro/page-document/content';
import { resolveStyle, sanitizeStyles } from '@openeduro/page-document/styles/model';
import { COLUMN_WIDTH_BOUNDS, ROW_HEIGHT_BOUNDS } from '@openeduro/page-document/styles/properties';
import type { Length } from '@openeduro/page-document/styles/values';
import {
  insertColumn,
  insertRow,
  removeColumn,
  removeRow,
  withPartSize,
  type EditedTable,
} from '@openeduro/page-document/table-edit';
import { TableBlock, type TableProps } from './blocks';
import { useEditedDevice, usePanelState } from './styles/panel-state';

const usePuck = createUsePuck();

/**
 * Lets the editor's own controls in the preview take clicks, drags and the keyboard above Puck's selection overlay,
 * without starting to drag the block.
 */
const overlayPortal = (element: HTMLElement | null) =>
  registerOverlayPortal(element, { disableDrag: true });

/**
 * A click on the editor's own controls stays with them. Puck selects a block from a native click listener on each
 * block's element, so a click let through would select the block around the table. As Puck's own in-place fields
 * do, the click is handled and stopped in the capture phase, before it reaches those listeners.
 */
const keepClick = (event: SyntheticEvent) => event.stopPropagation();

type Size = Length | null;
type Part = 'column' | 'row';

/**
 * Changes the stored table (its texts, not the editor's in-place fields). Says whether anything changed: a change
 * that changes nothing is not dispatched, so it leaves no step to undo.
 */
function useTableUpdate(id: string) {
  const getPuck = useGetPuck();
  return (change: (table: EditedTable) => EditedTable, recordHistory = true): boolean => {
    const { getItemById, getSelectorForId, dispatch } = getPuck();
    const item = getItemById(id);
    const selector = getSelectorForId(id);
    if (!item || !selector) return false;
    const stored: EditedTable = {
      rows: tableData({ rows: item.props.rows }).rows.map((cells) => ({
        cells: cells.map((text) => ({ text })),
      })),
      styles: sanitizeStyles(item.props.styles),
    };
    const changed = change(stored);
    if (changed === stored) return false;
    dispatch({
      type: 'replace',
      destinationIndex: selector.index,
      destinationZone: selector.zone,
      data: { ...item, props: { ...item.props, ...changed } },
      recordHistory,
    });
    return true;
  };
}

const RANGES: Record<Part, readonly [number, number]> = {
  column: COLUMN_WIDTH_BOUNDS['%'] ?? [1, 100],
  row: ROW_HEIGHT_BOUNDS.px ?? [16, 1000],
};
const UNITS = { column: '%', row: 'px' } as const;
/** How thick a handle is, in px. */
const HANDLE = 8;
/** How far the pointer moves before a press on a handle is a drag, in px. */
const DRAG_THRESHOLD = 3;

const clamp = (value: number, [min, max]: readonly [number, number]) =>
  Math.min(max, Math.max(min, Math.round(value)));

/** A column's width in % of the table, or a row's height in px; none for a table not laid out. */
function toSize(part: Part, pixels: number, total: number): Length | null {
  if (part === 'column' && total <= 0) return null;
  const value = part === 'column' ? (pixels / total) * 100 : pixels;
  return { value: clamp(value, RANGES[part]), unit: UNITS[part] };
}

/** A column's width or a row's height in px as the preview shows it now, and the table's width. */
function measure(box: HTMLElement | null, part: Part, index: number) {
  const table = box?.querySelector('table');
  const element =
    part === 'column'
      ? table?.rows[0]?.cells[index]
      : table?.querySelector(`[data-oe-row="${index}"]`);
  const rect = element?.getBoundingClientRect();
  return {
    pixels: (part === 'column' ? rect?.width : rect?.height) ?? 0,
    total: table?.getBoundingClientRect().width ?? 0,
  };
}

/**
 * Puts each handle on its column's right edge or its row's bottom edge, kept inside the scroll box (a handle past
 * its edge would make the box scroll). Written to the handles directly: the layout is the browser's. A handle with
 * an automatic size gets the size the preview shows as its value, for screen readers.
 */
function placeHandles(box: HTMLElement, table: HTMLTableElement) {
  const origin = box.getBoundingClientRect();
  const x = (value: number) => value - origin.left + box.scrollLeft;
  const y = (value: number) => value - origin.top + box.scrollTop;
  const bounds = table.getBoundingClientRect();
  const within = (edge: number, size: number) =>
    Math.max(0, Math.min(edge - HANDLE / 2, size - HANDLE));
  for (const handle of box.querySelectorAll<HTMLElement>('[data-oe-handle]')) {
    const index = Number(handle.dataset.oeIndex);
    if (handle.dataset.oeHandle === 'column') {
      const cell = table.rows[0]?.cells[index]?.getBoundingClientRect();
      if (!cell) continue;
      if (handle.dataset.oeAuto) {
        const shown = toSize('column', cell.width, bounds.width)?.value ?? RANGES.column[0];
        handle.setAttribute('aria-valuenow', String(shown));
      }
      Object.assign(handle.style, {
        left: `${within(x(cell.right), box.scrollWidth)}px`,
        top: `${y(bounds.top)}px`,
        width: `${HANDLE}px`,
        height: `${bounds.height}px`,
      });
    } else {
      const row = table.querySelector(`[data-oe-row="${index}"]`)?.getBoundingClientRect();
      if (!row) continue;
      if (handle.dataset.oeAuto) {
        handle.setAttribute('aria-valuenow', String(clamp(row.height, RANGES.row)));
      }
      Object.assign(handle.style, {
        left: `${x(bounds.left)}px`,
        top: `${within(y(row.bottom), box.scrollHeight)}px`,
        width: `${bounds.width}px`,
        height: `${HANDLE}px`,
      });
    }
  }
}

/** The size of an add or remove button, its distance from a cell's corner, and how near an edge shows a "+", in px. */
const CONTROL = 24;
const INSET = 4;
const NEAR = 12;

/** What the pointer is over: a column and a row, and the column or row edge it is near (whose "+" shows). */
interface Hover {
  column: number | null;
  row: number | null;
  columnEdge: number | null;
  rowEdge: number | null;
}
const NO_HOVER: Hover = { column: null, row: null, columnEdge: null, rowEdge: null };

/** The table's columns and rows in the preview, with their edges (one more than columns or rows). */
function layoutOf(table: HTMLTableElement) {
  const cells = Array.from(table.rows[0]?.cells ?? [], (cell) => cell.getBoundingClientRect());
  const rows = Array.from(table.querySelectorAll('[data-oe-row]'), (row) =>
    row.getBoundingClientRect(),
  );
  const [firstCell] = cells;
  const [firstRow] = rows;
  return {
    bounds: table.getBoundingClientRect(),
    cells,
    rows,
    columnEdges: firstCell ? [firstCell.left, ...cells.map((cell) => cell.right)] : [],
    rowEdges: firstRow ? [firstRow.top, ...rows.map((row) => row.bottom)] : [],
  };
}

type Layout = ReturnType<typeof layoutOf>;

/** Where a column's or a row's "−" sits: the top right corner (a row's first, left of its first column's). */
const removeColumnAt = (cell: DOMRect) => ({
  left: cell.right - INSET - CONTROL,
  top: cell.top + INSET,
});
const removeRowAt = (row: DOMRect, index: number) => ({
  left: row.right - INSET - CONTROL - (index === 0 ? CONTROL + INSET : 0),
  top: row.top + INSET,
});
const isOver = (x: number, y: number, at: { left: number; top: number }) =>
  x >= at.left && x <= at.left + CONTROL && y >= at.top && y <= at.top + CONTROL;

function hoverAt(layout: Layout, x: number, y: number): Hover {
  const { bounds, cells, rows, columnEdges, rowEdges } = layout;
  if (
    x < bounds.left - NEAR ||
    x > bounds.right + NEAR ||
    y < bounds.top - NEAR ||
    y > bounds.bottom + NEAR
  ) {
    return NO_HOVER;
  }
  const column = cells.findIndex((cell) => x >= cell.left && x < cell.right);
  const row = rows.findIndex((box) => y >= box.top && y < box.bottom);
  const columnCell = cells[column];
  const rowBox = rows[row];
  // Over a "−", no "+" shows on the edge next to it.
  const overRemove =
    (columnCell !== undefined && isOver(x, y, removeColumnAt(columnCell))) ||
    (rowBox !== undefined && isOver(x, y, removeRowAt(rowBox, row)));
  const columnEdge = overRemove ? -1 : columnEdges.findIndex((edge) => Math.abs(x - edge) <= NEAR);
  const rowEdge = overRemove ? -1 : rowEdges.findIndex((edge) => Math.abs(y - edge) <= NEAR);
  return {
    column: column >= 0 ? column : null,
    row: row >= 0 ? row : null,
    columnEdge: columnEdge >= 0 ? columnEdge : null,
    rowEdge: rowEdge >= 0 ? rowEdge : null,
  };
}

/**
 * Puts the add and remove buttons in place and shows the ones the pointer is at: a column's or a row's "−" in its
 * top right corner, a "+" in the middle of the edge the pointer is near (it stays there, so the rest of the edge can
 * be dragged; the developer's request in B3). A button focused from the keyboard shows itself (CSS).
 */
function placeControls(box: HTMLElement, layout: Layout, hover: Hover) {
  const { bounds, cells, rows, columnEdges, rowEdges } = layout;
  // Kept on the table, so a button at its edge never makes the scroll box scroll.
  const origin = box.getBoundingClientRect();
  const within = (value: number, start: number, end: number) =>
    Math.max(start, Math.min(value, end - CONTROL));
  const x = (value: number) =>
    within(value, bounds.left, bounds.right) - origin.left + box.scrollLeft;
  const y = (value: number) =>
    within(value, bounds.top, bounds.bottom) - origin.top + box.scrollTop;
  for (const control of box.querySelectorAll<HTMLElement>('[data-oe-control]')) {
    const index = Number(control.dataset.oeIndex);
    let at: { left: number; top: number } | undefined;
    let shown = false;
    const cell = cells[index];
    const row = rows[index];
    const columnEdge = columnEdges[index];
    const rowEdge = rowEdges[index];
    switch (control.dataset.oeControl) {
      case 'remove-column':
        at = cell && removeColumnAt(cell);
        shown = hover.column === index;
        break;
      case 'remove-row':
        at = row && removeRowAt(row, index);
        shown = hover.row === index;
        break;
      case 'insert-column':
        shown = hover.columnEdge === index;
        // In the middle of the edge, so the rest of it can still be dragged to size the column.
        at =
          columnEdge === undefined
            ? undefined
            : { left: columnEdge - CONTROL / 2, top: (bounds.top + bounds.bottom - CONTROL) / 2 };
        break;
      case 'insert-row':
        shown = hover.rowEdge === index;
        at =
          rowEdge === undefined
            ? undefined
            : { left: (bounds.left + bounds.right - CONTROL) / 2, top: rowEdge - CONTROL / 2 };
        break;
    }
    if (!at) continue;
    control.style.left = `${x(at.left)}px`;
    control.style.top = `${y(at.top)}px`;
    control.toggleAttribute('data-oe-shown', shown);
  }
}

const partsOf = (editor: RefObject<HTMLDivElement | null>) => {
  const box = editor.current?.querySelector<HTMLElement>('.oe-table-scroll');
  const table = box?.querySelector('table');
  return box && table ? { box, table } : null;
};

const place = (box: HTMLElement, table: HTMLTableElement, hover: Hover) => {
  placeHandles(box, table);
  placeControls(box, layoutOf(table), hover);
};

/**
 * Keeps the handles and buttons on their edges after every render and whenever the table, a row or a column changes
 * size, and shows the buttons the pointer is at. The preview's cells take no pointer events (Puck), so the pointer is
 * followed on the preview's document; leaving it hides the buttons.
 */
function useTableOverlay(
  editor: RefObject<HTMLDivElement | null>,
  active: boolean,
  hover: MutableRefObject<Hover>,
  shape: string,
) {
  useLayoutEffect(() => {
    const parts = partsOf(editor);
    if (active && parts) place(parts.box, parts.table, hover.current);
  });
  useLayoutEffect(() => {
    const parts = partsOf(editor);
    if (!active || !parts) return undefined;
    const { box, table } = parts;
    // The preview is an iframe: observe and listen with its own window and document.
    const view = box.ownerDocument.defaultView;
    if (!view) return undefined;
    const observer = new view.ResizeObserver(() => place(box, table, hover.current));
    for (const element of [table, ...table.rows, ...(table.rows[0]?.cells ?? [])]) {
      observer.observe(element);
    }
    let frame = 0;
    const follow = (event: PointerEvent) => {
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(() => {
        const layout = layoutOf(table);
        hover.current = hoverAt(layout, event.clientX, event.clientY);
        placeControls(box, layout, hover.current);
      });
    };
    const leave = () => {
      view.cancelAnimationFrame(frame);
      hover.current = NO_HOVER;
      placeControls(box, layoutOf(table), NO_HOVER);
    };
    const root = box.ownerDocument.documentElement;
    box.ownerDocument.addEventListener('pointermove', follow);
    root.addEventListener('pointerleave', leave);
    return () => {
      observer.disconnect();
      view.cancelAnimationFrame(frame);
      box.ownerDocument.removeEventListener('pointermove', follow);
      root.removeEventListener('pointerleave', leave);
    };
  }, [editor, active, hover, shape]);
}

/**
 * A handle on a column's right edge or a row's bottom edge: dragged with the main pointer button, or focused and moved
 * with the arrow keys (Shift: by 10; one step to undo per key held), Delete for an automatic size. The panel's fields
 * are the other way (WCAG 2.5.7). The handles sit over the table, not in its cells, so they are not read as cell text.
 */
function SizeHandle({
  part,
  index,
  size,
  measured,
  onChange,
}: {
  part: Part;
  index: number;
  size: Size;
  measured: () => { pixels: number; total: number };
  onChange: (size: Size, recordHistory: boolean) => void;
}) {
  const t = useTranslations('web.builder');
  const drag = useRef<{
    start: number;
    pixels: number;
    total: number;
    last: Size;
    /** Whether the pointer moved past the threshold: a click alone changes nothing. */
    moved: boolean;
    frame: number;
  } | null>(null);
  const pending = useRef<Length | null>(null);
  const coordinate = (event: ReactPointerEvent) =>
    part === 'column' ? event.clientX : event.clientY;
  const dragged = (event: ReactPointerEvent) => {
    const from = drag.current;
    return from ? toSize(part, from.pixels + coordinate(event) - from.start, from.total) : null;
  };
  /** A drag cut short (a cancelled or lost pointer) keeps the size reached, as one step to undo. */
  const endDrag = () => {
    const from = drag.current;
    drag.current = null;
    if (!from?.moved) return;
    cancelAnimationFrame(from.frame);
    if (from.last) onChange(from.last, true);
  };
  const [decrease, increase] =
    part === 'column' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      onChange(null, true);
      return;
    }
    if (event.key !== decrease && event.key !== increase) return;
    event.preventDefault();
    event.stopPropagation();
    const step = (event.shiftKey ? 10 : 1) * (event.key === increase ? 1 : -1);
    const { pixels, total } = measured();
    const now = pending.current?.value ?? size?.value ?? toSize(part, pixels, total)?.value;
    if (now === undefined) return;
    const next = { value: clamp(now + step, RANGES[part]), unit: UNITS[part] };
    pending.current = next;
    onChange(next, false);
  };
  const onKeyUp = (event: ReactKeyboardEvent<HTMLElement>) => {
    const next = pending.current;
    if (!next) return;
    event.stopPropagation();
    pending.current = null;
    onChange(next, true);
  };
  const name =
    part === 'column'
      ? t('tableTools.columnWidth', { column: index + 1 })
      : t('tableTools.rowHeight', { row: index + 1 });
  return (
    <span
      ref={overlayPortal}
      role="separator"
      tabIndex={0}
      aria-label={name}
      aria-orientation={part === 'column' ? 'vertical' : 'horizontal'}
      aria-valuemin={RANGES[part][0]}
      aria-valuemax={RANGES[part][1]}
      {...(size ? { 'aria-valuenow': size.value } : {})}
      aria-valuetext={size ? `${size.value} ${size.unit}` : t('tableTools.automatic')}
      data-oe-handle={part}
      data-oe-index={index}
      data-oe-auto={size ? undefined : 'true'}
      className={`oe-table-handle oe-table-handle-${part}`}
      onClickCapture={keepClick}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      // Capture phase: Puck stops the pointer going further from an element that must not drag the block.
      onPointerDownCapture={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const { pixels, total } = measured();
        drag.current = {
          start: coordinate(event),
          pixels,
          total,
          last: null,
          moved: false,
          frame: 0,
        };
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        if (!from) return;
        if (!from.moved && Math.abs(coordinate(event) - from.start) < DRAG_THRESHOLD) return;
        from.moved = true;
        const next = dragged(event);
        if (!next) return;
        from.last = next;
        // The page changes at most once a frame, however fast the pointer moves.
        cancelAnimationFrame(from.frame);
        from.frame = requestAnimationFrame(() => onChange(next, false));
      }}
      onPointerUp={(event) => {
        const from = drag.current;
        const next = dragged(event);
        drag.current = null;
        if (!from?.moved) return;
        cancelAnimationFrame(from.frame);
        if (next) onChange(next, true);
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  );
}

type ControlKind = 'insert-column' | 'remove-column' | 'insert-row' | 'remove-row';

/** An add or remove button of the table, shown where the pointer is or when it has the keyboard focus. */
function TableControl({
  kind,
  index,
  label,
  disabled,
  current,
  onFocus,
  onPress,
}: {
  kind: ControlKind;
  index: number;
  label: string;
  disabled: boolean;
  /** The toolbar's one stop for Tab (the arrow keys move between its buttons). */
  current: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const removes = kind.startsWith('remove');
  return (
    <button
      ref={overlayPortal}
      type="button"
      data-oe-control={kind}
      data-oe-index={index}
      aria-label={label}
      title={label}
      aria-disabled={disabled}
      tabIndex={current ? 0 : -1}
      onFocus={onFocus}
      className={`oe-table-control ${removes ? 'oe-table-control-remove' : 'oe-table-control-insert'}`}
      onClickCapture={(event) => {
        keepClick(event);
        if (!disabled) onPress();
      }}
    >
      {removes ? <Minus aria-hidden="true" size={14} /> : <Plus aria-hidden="true" size={14} />}
    </button>
  );
}

/**
 * The table in the editor (PLAN 1.10 B2 and B3, ADR 0022): its cells and caption are edited in place; while it is
 * selected, a "−" in a column's or row's top right corner removes it, a "+" on an edge adds a column or a row there
 * (the developer's request in B3), and handles size the columns and rows on the edited device. The public page
 * renders `TableBlock` alone.
 */
export function EditableTable(props: TableProps & { id: string }) {
  const { id } = props;
  const t = useTranslations('web.builder');
  const editor = useRef<HTMLDivElement>(null);
  const hover = useRef<Hover>(NO_HOVER);
  const selected = usePuck((puck) => puck.selectedItem?.props.id === id);
  const device = useEditedDevice();
  const { announce } = usePanelState();
  const update = useTableUpdate(id);
  const { rows } = tableData({ rows: props.rows });
  const rowCount = rows.length;
  const columnCount = rows[0]?.length ?? 0;
  useTableOverlay(editor, selected, hover, `${rowCount}x${columnCount}`);
  // The toolbar's button reached with Tab; the arrow keys move from it.
  const [current, setCurrent] = useState(0);
  const styles = sanitizeStyles(props.styles);
  const widths = resolveStyle(styles, device, 'normal', 'columnWidths')?.value ?? [];
  const heights = resolveStyle(styles, device, 'normal', 'rowHeights')?.value ?? [];

  const setSize =
    (property: 'columnWidths' | 'rowHeights', index: number) =>
    (size: Size, recordHistory: boolean) =>
      update(
        (table) => ({
          ...table,
          styles: withPartSize(
            table.styles,
            device,
            property,
            index,
            size,
            property === 'columnWidths' ? columnCount : rowCount,
          ),
        }),
        recordHistory,
      );
  const box = () => editor.current?.querySelector<HTMLElement>('.oe-table-scroll') ?? null;
  const controlsOf = () =>
    Array.from(editor.current?.querySelectorAll<HTMLElement>('[data-oe-control]') ?? []);

  /** Changes the table, says what was done and keeps the focus on a button that is still there. */
  const act = (
    change: (table: EditedTable) => EditedTable,
    done: string,
    focus: { kind: ControlKind; index: number },
  ) => {
    if (!update(change)) return;
    announce(done);
    requestAnimationFrame(() =>
      editor.current
        ?.querySelector<HTMLElement>(
          `[data-oe-control="${focus.kind}"][data-oe-index="${focus.index}"]`,
        )
        ?.focus(),
    );
  };
  const position = (edge: number, count: number) =>
    edge === 0 ? 'start' : edge === count ? 'end' : 'between';
  const edges = (count: number) => Array.from({ length: count + 1 }, (_, edge) => edge);

  const controls: {
    kind: ControlKind;
    index: number;
    label: string;
    disabled: boolean;
    press: () => void;
  }[] = [
    ...edges(columnCount).map((edge) => ({
      kind: 'insert-column' as const,
      index: edge,
      label: t('tableTools.insertColumn', {
        position: position(edge, columnCount),
        before: edge,
        after: edge + 1,
      }),
      disabled: columnCount >= TABLE_LIMITS.columns,
      press: () =>
        act(
          (table) => insertColumn(table, edge),
          t('tableTools.columnAdded', { column: edge + 1 }),
          { kind: 'insert-column', index: edge + 1 },
        ),
    })),
    ...Array.from({ length: columnCount }, (_, column) => ({
      kind: 'remove-column' as const,
      index: column,
      label: t('tableTools.removeColumn', { column: column + 1 }),
      disabled: columnCount <= 1,
      press: () =>
        act(
          (table) => removeColumn(table, column),
          t('tableTools.columnRemoved', { column: column + 1 }),
          { kind: 'remove-column', index: Math.min(column, columnCount - 2) },
        ),
    })),
    ...edges(rowCount).map((edge) => ({
      kind: 'insert-row' as const,
      index: edge,
      label: t('tableTools.insertRow', {
        position: position(edge, rowCount),
        before: edge,
        after: edge + 1,
      }),
      disabled: rowCount >= TABLE_LIMITS.rows,
      press: () =>
        act((table) => insertRow(table, edge), t('tableTools.rowAdded', { row: edge + 1 }), {
          kind: 'insert-row',
          index: edge + 1,
        }),
    })),
    ...Array.from({ length: rowCount }, (_, row) => ({
      kind: 'remove-row' as const,
      index: row,
      label: t('tableTools.removeRow', { row: row + 1 }),
      disabled: rowCount <= 1,
      press: () =>
        act((table) => removeRow(table, row), t('tableTools.rowRemoved', { row: row + 1 }), {
          kind: 'remove-row',
          index: Math.min(row, rowCount - 2),
        }),
    })),
  ];
  const reachable = Math.min(current, controls.length - 1);

  /** The arrow keys, Home and End move between the toolbar's buttons (one stop for Tab). */
  const onToolbarKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const moves: Record<string, (from: number, last: number) => number> = {
      ArrowRight: (from, last) => Math.min(from + 1, last),
      ArrowDown: (from, last) => Math.min(from + 1, last),
      ArrowLeft: (from) => Math.max(from - 1, 0),
      ArrowUp: (from) => Math.max(from - 1, 0),
      Home: () => 0,
      End: (_, last) => last,
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    const buttons = controlsOf();
    const from = buttons.findIndex((button) => button === event.target);
    const next = move(from < 0 ? reachable : from, buttons.length - 1);
    buttons[next]?.focus();
  };

  const overlay = selected ? (
    <div className="oe-table-handles">
      <div role="toolbar" aria-label={t('tableTools.toolbar')} onKeyDown={onToolbarKey}>
        {controls.map((control, position) => (
          <TableControl
            key={`${control.kind}-${control.index}`}
            kind={control.kind}
            index={control.index}
            label={control.label}
            disabled={control.disabled}
            current={position === reachable}
            onFocus={() => setCurrent(position)}
            onPress={control.press}
          />
        ))}
      </div>
      {Array.from({ length: columnCount }, (_, column) => (
        <SizeHandle
          key={`column-${column}`}
          part="column"
          index={column}
          size={widths[column] ?? null}
          measured={() => measure(box(), 'column', column)}
          onChange={setSize('columnWidths', column)}
        />
      ))}
      {Array.from({ length: rowCount }, (_, row) => (
        <SizeHandle
          key={`row-${row}`}
          part="row"
          index={row}
          size={heights[row] ?? null}
          measured={() => measure(box(), 'row', row)}
          onChange={setSize('rowHeights', row)}
        />
      ))}
    </div>
  ) : null;

  return (
    <div ref={editor} className="oe-table-editor">
      <TableBlock {...props} overlay={overlay} />
    </div>
  );
}
