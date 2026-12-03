'use client';

import { Button } from '@openeduro/ui';
import { createUsePuck, registerOverlayPortal, useGetPuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { tableData } from '../../../lib/page-content';
import { resolveStyle, sanitizeStyles } from '../../../lib/page-styles/model';
import { COLUMN_WIDTH_BOUNDS, ROW_HEIGHT_BOUNDS } from '../../../lib/page-styles/properties';
import type { Length } from '../../../lib/page-styles/values';
import {
  insertColumn,
  insertRow,
  removeColumn,
  removeRow,
  withPartSize,
  type EditedTable,
} from '../../../lib/table-edit';
import { TableBlock, type TableProps } from './blocks';
import { useEditedDevice } from './style-fields';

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
function placeHandles(box: HTMLElement) {
  const table = box.querySelector('table');
  if (!table) return;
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

/** Keeps the handles on their edges after every render and whenever the table, a row or a column changes size. */
function useHandlePlacement(editor: RefObject<HTMLDivElement | null>, active: boolean) {
  useLayoutEffect(() => {
    const box = editor.current?.querySelector<HTMLElement>('.oe-table-scroll');
    if (!active || !box) return;
    placeHandles(box);
    // The preview is an iframe: observe with its own window's ResizeObserver.
    const Observer = box.ownerDocument.defaultView?.ResizeObserver;
    const table = box.querySelector('table');
    if (!Observer || !table) return;
    const observer = new Observer(() => placeHandles(box));
    for (const element of [table, ...table.rows, ...(table.rows[0]?.cells ?? [])]) {
      observer.observe(element);
    }
    return () => observer.disconnect();
  });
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
  const drag = useRef<{ start: number; pixels: number; total: number; last: Size } | null>(null);
  const pending = useRef<Length | null>(null);
  const coordinate = (event: ReactPointerEvent) =>
    part === 'column' ? event.clientX : event.clientY;
  const dragged = (event: ReactPointerEvent) => {
    const from = drag.current;
    return from ? toSize(part, from.pixels + coordinate(event) - from.start, from.total) : null;
  };
  /** A drag cut short (a cancelled or lost pointer) keeps the size reached, as one step to undo. */
  const endDrag = () => {
    const last = drag.current?.last;
    drag.current = null;
    if (last) onChange(last, true);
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
        drag.current = { start: coordinate(event), pixels, total, last: null };
      }}
      onPointerMove={(event) => {
        const next = dragged(event);
        if (!next || !drag.current) return;
        drag.current.last = next;
        onChange(next, false);
      }}
      onPointerUp={(event) => {
        const next = dragged(event);
        drag.current = null;
        if (next) onChange(next, true);
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  );
}

interface Cell {
  row: number;
  column: number;
}

/** The cell an event happened in: its row's position in the data and its own position in the row. */
function cellOf(event: SyntheticEvent): Cell | null {
  // The preview is an iframe: its elements are not instances of this window's classes, so no `instanceof`.
  const target = event.target as Partial<Element>;
  if (typeof target.closest !== 'function') return null;
  const cell = target.closest('td, th');
  const row = Number(cell?.closest('tr')?.getAttribute('data-oe-row') ?? Number.NaN);
  const column = cell && 'cellIndex' in cell ? Number(cell.cellIndex) : Number.NaN;
  return Number.isInteger(row) && Number.isInteger(column) ? { row, column } : null;
}

interface Action {
  key: string;
  label: string;
  disabled: boolean;
  change: (table: EditedTable) => EditedTable;
  /** The chosen cell afterwards, so it stays the same cell. */
  next: Cell;
  /** What is announced once it is done. */
  done: string;
}

/**
 * The table in the editor (PLAN 1.10 B2, ADR 0022): its cells and caption are edited in place, and while it is
 * selected it shows a toolbar to add and remove rows and columns around the chosen cell, and handles to size the
 * columns and rows on the edited device. The public page renders `TableBlock` alone.
 */
export function EditableTable(props: TableProps & { id: string }) {
  const { id } = props;
  const t = useTranslations('web.builder');
  const editor = useRef<HTMLDivElement>(null);
  const selected = usePuck((puck) => puck.selectedItem?.props.id === id);
  const device = useEditedDevice();
  const update = useTableUpdate(id);
  const [chosen, setChosen] = useState<Cell | null>(null);
  const [announcement, setAnnouncement] = useState('');
  useHandlePlacement(editor, selected);
  const { rows } = tableData({ rows: props.rows });
  const rowCount = rows.length;
  const columnCount = rows[0]?.length ?? 0;
  // The chosen cell within the table as it is now (after an undo or a change in the panel too).
  const current =
    chosen && rowCount > 0 && columnCount > 0
      ? {
          row: Math.min(chosen.row, rowCount - 1),
          column: Math.min(chosen.column, columnCount - 1),
        }
      : null;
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
  const track = (event: SyntheticEvent) => {
    const cell = cellOf(event);
    if (cell) setChosen(cell);
  };

  const overlay = selected ? (
    <div className="oe-table-handles">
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

  // The same six buttons whatever the cell, so the keyboard focus stays on the one pressed.
  const actions: Action[] = current
    ? [
        {
          key: 'rowAbove',
          label: t('tableTools.rowAbove'),
          disabled: false,
          change: (table) => insertRow(table, current.row),
          next: { ...current, row: current.row + 1 },
          done: t('tableTools.rowAdded', { row: current.row + 1 }),
        },
        {
          key: 'rowBelow',
          label: t('tableTools.rowBelow'),
          disabled: false,
          change: (table) => insertRow(table, current.row + 1),
          next: current,
          done: t('tableTools.rowAdded', { row: current.row + 2 }),
        },
        {
          key: 'removeRow',
          label: t('tableTools.removeRow', { row: current.row + 1 }),
          disabled: rowCount <= 1,
          change: (table) => removeRow(table, current.row),
          next: current,
          done: t('tableTools.rowRemoved', { row: current.row + 1 }),
        },
        {
          key: 'columnBefore',
          label: t('tableTools.columnBefore'),
          disabled: false,
          change: (table) => insertColumn(table, current.column),
          next: { ...current, column: current.column + 1 },
          done: t('tableTools.columnAdded', { column: current.column + 1 }),
        },
        {
          key: 'columnAfter',
          label: t('tableTools.columnAfter'),
          disabled: false,
          change: (table) => insertColumn(table, current.column + 1),
          next: current,
          done: t('tableTools.columnAdded', { column: current.column + 2 }),
        },
        {
          key: 'removeColumn',
          label: t('tableTools.removeColumn', { column: current.column + 1 }),
          disabled: columnCount <= 1,
          change: (table) => removeColumn(table, current.column),
          next: current,
          done: t('tableTools.columnRemoved', { column: current.column + 1 }),
        },
      ]
    : [];

  return (
    <div
      ref={editor}
      className="oe-table-editor"
      onFocusCapture={track}
      onPointerDownCapture={track}
    >
      <TableBlock {...props} overlay={overlay} />
      {selected ? (
        <div
          ref={overlayPortal}
          role="group"
          aria-label={t('tableTools.toolbar')}
          className="oe-table-tools"
          onClickCapture={(event) => {
            // The buttons handle their own clicks; a click elsewhere in the toolbar only stops here.
            const target = event.target as Partial<Element>;
            if (!target.closest?.('button')) keepClick(event);
          }}
        >
          <p aria-live="polite" className="oe-table-tools-status">
            {announcement ? `${announcement} ` : ''}
            {current
              ? t('tableTools.current', { row: current.row + 1, column: current.column + 1 })
              : t('tableTools.none')}
          </p>
          {actions.map((action) => (
            <Button
              key={action.key}
              type="button"
              variant="outline"
              size="sm"
              aria-disabled={action.disabled}
              onClickCapture={(event) => {
                keepClick(event);
                if (action.disabled || !update(action.change)) return;
                setChosen(action.next);
                setAnnouncement(action.done);
              }}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
