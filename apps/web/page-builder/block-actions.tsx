'use client';

import { ActionBar, useGetPuck } from '@puckeditor/core';
import { ArrowDown, ArrowUp, CornerDownRight, CornerLeftUp, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { insertPlace, locateBlock, movesFor, type Move, type Moves } from './block-moves';
import type { BlockType } from './blocks';
import { STYLE_PROPERTIES, slotOf } from './editor-config';
import { usePanelState, usePuck } from './styles/panel-state';
import { useBuilderText } from './editor-fields';

const isBlockType = (type: unknown): type is BlockType =>
  typeof type === 'string' && Object.hasOwn(STYLE_PROPERTIES, type);

type MoveKind = keyof Moves;
const MOVES: readonly { kind: MoveKind; icon: ReactNode }[] = [
  { kind: 'up', icon: <ArrowUp aria-hidden="true" size={16} /> },
  { kind: 'down', icon: <ArrowDown aria-hidden="true" size={16} /> },
  { kind: 'out', icon: <CornerLeftUp aria-hidden="true" size={16} /> },
  { kind: 'into', icon: <CornerDownRight aria-hidden="true" size={16} /> },
];

/**
 * After a move the block's action bar may be drawn again elsewhere in the preview: the focus goes back to the same
 * move, or to another one the block still has, so a keyboard user can keep moving it.
 */
function refocus(kind: MoveKind) {
  requestAnimationFrame(() => {
    const preview = document.getElementById('preview-frame') as HTMLIFrameElement | null;
    const buttons = preview?.contentDocument?.querySelectorAll<HTMLElement>('[data-oe-move]');
    const list = Array.from(buttons ?? []);
    const enabled = list.filter((button) => button.getAttribute('aria-disabled') !== 'true');
    (enabled.find((button) => button.dataset.oeMove === kind) ?? enabled[0])?.focus();
  });
}

/** Moving the selected block without dragging (ADR 0019 and 0024; WCAG 2.1.1, 2.5.7). */
function MoveActions() {
  const t = useTranslations('web.builder');
  const getPuck = useGetPuck();
  const { announce } = usePanelState();
  const id = usePuck((puck) => puck.selectedItem?.props.id);
  const data = usePuck((puck) => puck.appState.data);
  const moves = typeof id === 'string' ? movesFor(data, id, slotOf) : {};
  const move = (kind: MoveKind, target: Move | undefined) => {
    if (!target || typeof id !== 'string') return;
    const { dispatch, selectedItem } = getPuck();
    dispatch({ type: 'move', ...target });
    // The moved block stays selected, at its new place.
    dispatch({
      type: 'setUi',
      ui: { itemSelector: { index: target.destinationIndex, zone: target.destinationZone } },
    });
    const place = locateBlock(getPuck().appState.data, id, slotOf);
    const type = selectedItem?.type;
    if (place && isBlockType(type)) {
      announce(
        t('move.moved', {
          block: t(`blocks.${type}`),
          position: place.index + 1,
          count: place.count,
        }),
      );
    }
    refocus(kind);
  };
  return (
    <ActionBar.Group>
      {MOVES.map(({ kind, icon }) => {
        const target = moves[kind];
        return (
          <button
            key={kind}
            type="button"
            data-oe-move={kind}
            className="oe-block-action"
            aria-label={t(`move.${kind}`)}
            title={t(`move.${kind}`)}
            aria-disabled={!target}
            onClick={(event) => {
              event.stopPropagation();
              move(kind, target);
            }}
          >
            {icon}
          </button>
        );
      })}
    </ActionBar.Group>
  );
}

/** Puck's action bar of the selected block, with the moves before its own actions (duplicate, delete). */
export function BlockActionBar({
  label,
  children,
  parentAction,
}: {
  label?: string;
  children: ReactNode;
  parentAction: ReactNode;
}) {
  return (
    <ActionBar>
      <ActionBar.Group>
        {parentAction}
        {label ? <ActionBar.Label label={label} /> : null}
      </ActionBar.Group>
      <MoveActions />
      <ActionBar.Group>{children}</ActionBar.Group>
    </ActionBar>
  );
}

/**
 * A block in the list of blocks, inserted without dragging (ADR 0019): into the selected container, after the
 * selected block, or at the end of the page; the new block is selected and announced. The list's item is Puck's own
 * focusable "button" (it drags): Enter on it inserts, and a "+" beside its name does for a pointer. The "+" is not a
 * second control inside that button (WCAG 4.1.2), so it is hidden from assistive technology.
 */
export function InsertableDrawerItem({ children, name }: { children: ReactNode; name: string }) {
  const t = useBuilderText();
  const getPuck = useGetPuck();
  const { announce } = usePanelState();
  const wrapper = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const known = isBlockType(name);
  const block = known ? t(`blocks.${name}`) : name;
  const insert = useRef<() => void>(() => undefined);
  // The latest insert for the item's own key listener, set after each render.
  useEffect(() => {
    insert.current = () => {
      if (!known) return;
      const { appState, selectedItem, dispatch, getItemById } = getPuck();
      const { place, relation, anchorId } = insertPlace(
        appState.data,
        selectedItem ?? null,
        slotOf,
      );
      dispatch({
        type: 'insert',
        componentType: name,
        destinationIndex: place.index,
        destinationZone: place.zone,
      });
      dispatch({ type: 'setUi', ui: { itemSelector: { index: place.index, zone: place.zone } } });
      const anchorType = anchorId ? getItemById(anchorId)?.type : undefined;
      const anchor = isBlockType(anchorType) ? t(`blocks.${anchorType}`) : '';
      announce(
        relation === 'end'
          ? t('insert.end', { block })
          : t(`insert.${relation}`, { block, anchor }),
      );
    };
  });

  // Enter on Puck's item (Space starts its keyboard drag), said in the item's description.
  useEffect(() => {
    const item = wrapper.current?.closest<HTMLElement>('[data-puck-drawer-item]');
    if (!item || !known) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.target !== item) return;
      event.preventDefault();
      insert.current();
    };
    // Puck's drag library sets its own description too: the hint is kept beside it whenever it changes.
    const describe = () => {
      const described = item.getAttribute('aria-describedby') ?? '';
      if (!described.split(' ').includes(hintId)) {
        item.setAttribute('aria-describedby', `${hintId} ${described}`.trim());
      }
    };
    describe();
    const observer = new MutationObserver(describe);
    observer.observe(item, { attributes: true, attributeFilter: ['aria-describedby'] });
    item.setAttribute('aria-keyshortcuts', 'Enter');
    item.addEventListener('keydown', onKeyDown);
    return () => {
      observer.disconnect();
      item.removeEventListener('keydown', onKeyDown);
    };
  }, [hintId, known]);
  if (!known) return <>{children}</>;
  return (
    <div ref={wrapper} className="flex items-center gap-1">
      <div className="min-w-0 flex-1">{children}</div>
      <span id={hintId} hidden>
        {t('insert.hint')}
      </span>
      <span
        aria-hidden="true"
        className="oe-insert-action"
        title={t('insert.action', { block })}
        // The list's item is draggable: a press on the "+" inserts instead of starting a drag.
        onPointerDownCapture={(event) => event.stopPropagation()}
        onClick={() => insert.current()}
      >
        <Plus aria-hidden="true" size={16} />
      </span>
    </div>
  );
}
