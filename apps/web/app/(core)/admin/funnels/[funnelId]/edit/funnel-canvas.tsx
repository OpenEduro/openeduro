'use client';

import { canInsert, canMove, sameSlot, type Slot, type StepType } from '@openeduro/funnels/edit';
import { FUNNEL_STEPS_MAX, type FunnelDefinition } from '@openeduro/funnels/rules';
import { Button, Menu, cn } from '@openeduro/ui';
import {
  BaseEdge,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  BellRing,
  CalendarClock,
  CircleAlert,
  Clock,
  CornerDownRight,
  Eraser,
  FileText,
  Hourglass,
  KeyRound,
  LogIn,
  Maximize,
  MessageSquare,
  Minus,
  Plus,
  Split,
  Tag,
  TicketPercent,
  Workflow,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode,
} from 'react';
import {
  END_HEIGHT,
  END_WIDTH,
  ENTRY_NODE,
  NODE_HEIGHT,
  NODE_WIDTH,
  PLUS_SIZE,
  funnelLayout,
  nearestPlus,
  stepNode,
  type LayoutNode,
} from '../../../../../../lib/funnel-layout';
import type { StepText } from './step-text';

/** The "+" menu's groups, in their order. */
const STEP_GROUPS = {
  actions: ['page', 'access', 'coupon', 'notice', 'alert', 'action', 'untag'],
  waiting: ['wait', 'date', 'until'],
  ways: ['condition', 'goto', 'move'],
} as const satisfies Record<string, readonly StepType[]>;
const ICONS: Record<StepType | 'entry', typeof Tag> = {
  entry: LogIn,
  page: FileText,
  access: KeyRound,
  coupon: TicketPercent,
  action: Tag,
  untag: Eraser,
  wait: Clock,
  until: Hourglass,
  condition: Split,
  goto: CornerDownRight,
  date: CalendarClock,
  notice: MessageSquare,
  alert: BellRing,
  move: Workflow,
};
const SIZES: Record<LayoutNode['kind'], { width: number; height: number }> = {
  entry: { width: NODE_WIDTH, height: NODE_HEIGHT },
  step: { width: NODE_WIDTH, height: NODE_HEIGHT },
  plus: { width: PLUS_SIZE, height: PLUS_SIZE },
  end: { width: END_WIDTH, height: END_HEIGHT },
};
const ZOOM = { min: 0.25, max: 1.5, step: 1.2 };

export interface CanvasProps {
  definition: FunnelDefinition;
  /** The selected node: a step's id, `entry`, or null. */
  selected: string | null;
  /** The step that waits for its new place ("Przenieś"), or null. */
  moving: string | null;
  /** Steps that need finishing; `null` stands for the entry. */
  unfinished: ReadonlySet<string | null>;
  entryText: StepText;
  textOf: (id: string) => StepText;
  onSelect: (id: string | null) => void;
  onAdd: (slot: Slot, type: StepType) => void;
  /** The menu a step was added from has closed: the focus can go to the step's settings. */
  onAdded: () => void;
  onMove: (id: string, slot: Slot) => void;
}

interface CanvasState extends CanvasProps {
  /** The step being dragged, or waiting for its new place. */
  carried: string | null;
  /** Where the dragged step would land. */
  target: Slot | null;
}
const CanvasContext = createContext<CanvasState | null>(null);
function useCanvas(): CanvasState {
  const state = useContext(CanvasContext);
  if (!state) throw new Error('The canvas nodes need their canvas');
  return state;
}

type CanvasNode = Node<{ layout: LayoutNode }, 'canvas'>;

const hidden =
  '!pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent opacity-0';

/** One node: a step or the entry as a button, a "+", or the end of a branch. */
function CanvasNodeView({ data: { layout } }: NodeProps<CanvasNode>) {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} className={hidden} />
      {layout.kind === 'plus' ? (
        <PlusView slot={layout.slot} />
      ) : layout.kind === 'end' ? (
        <EndView />
      ) : (
        <StepView id={layout.kind === 'entry' ? null : layout.step.id} />
      )}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className={hidden} />
    </>
  );
}
const NODE_TYPES = { canvas: CanvasNodeView };

/** Straight down, with one turn halfway when the next node stands aside (a fork's branches). */
function Elbow({ sourceX, sourceY, targetX, targetY, style }: EdgeProps) {
  const middle = (sourceY + targetY) / 2;
  return (
    <BaseEdge
      path={`M${sourceX},${sourceY} V${middle} H${targetX} V${targetY}`}
      {...(style ? { style } : {})}
    />
  );
}
const EDGE_TYPES = { elbow: Elbow };

function EndView() {
  const t = useTranslations('web.funnels.editor');
  return (
    <div className="flex h-full items-center justify-center rounded-full bg-neutral-background text-xs font-medium text-neutral-foreground">
      {t('end')}
    </div>
  );
}

/** A step; `null` is the entry. */
function StepView({ id }: { id: string | null }) {
  const t = useTranslations('web.funnels.editor');
  const { definition, selected, unfinished, entryText, textOf, onSelect, carried } = useCanvas();
  const text = id === null ? entryText : textOf(id);
  const type = id === null ? 'entry' : definition.steps.find((step) => step.id === id)?.type;
  const Icon = ICONS[type ?? 'entry'];
  const pressed = selected === (id ?? ENTRY_NODE);
  const wrong = unfinished.has(id);
  return (
    <button
      type="button"
      data-funnel-node={id === null ? ENTRY_NODE : stepNode(id)}
      aria-pressed={pressed}
      onClick={() => onSelect(id ?? ENTRY_NODE)}
      className={cn(
        'flex h-full w-full items-center gap-3 rounded-lg border bg-surface px-3 text-left shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        wrong ? 'border-danger-foreground' : 'border-border-strong hover:border-control-border',
        pressed && 'ring-2 ring-primary',
        carried !== null && carried === id && 'opacity-70 shadow-lg',
      )}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-text-secondary">{text.type}</span>
        <span className="truncate text-sm font-medium text-text-primary">{text.title}</span>
        {text.detail ? (
          <span className="truncate text-xs text-text-secondary">{text.detail}</span>
        ) : null}
      </span>
      {wrong ? (
        <span className="text-danger-foreground">
          <CircleAlert aria-hidden="true" className="size-5" />
          <span className="sr-only">{t('unfinished')}</span>
        </span>
      ) : null}
    </button>
  );
}

/** "+": adds a step there, or takes the step that is being moved. */
function PlusView({ slot }: { slot: Slot }) {
  const t = useTranslations('web.funnels.editor');
  const { definition, entryText, textOf, onAdd, onAdded, onMove, moving, carried, target } =
    useCanvas();
  const added = useRef(false);
  // Numbered, as steps with the same settings have the same title.
  const before =
    slot.after === null
      ? entryText.title
      : t('numbered', {
          number: definition.steps.findIndex(({ id }) => id === slot.after) + 1,
          step: textOf(slot.after).title,
        });
  const place = t(`places.${slot.branch}`, { step: before });
  const branch = slot.branch === 'next' ? null : t(`branches.${slot.branch}`);
  const fits = carried !== null && canMove(definition, carried, slot);
  const over = target !== null && sameSlot(target, slot);
  const round = cn(
    'size-8 rounded-full border bg-surface p-0',
    fits ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong',
    over && 'scale-125 ring-2 ring-ring ring-offset-2',
  );
  return (
    <div className="nodrag nopan relative">
      {branch ? (
        <span className="absolute top-1/2 right-full mr-2 -translate-y-1/2 rounded-full bg-neutral-background px-2 py-0.5 text-xs font-medium text-neutral-foreground">
          {branch}
        </span>
      ) : null}
      {carried === null ? (
        <Menu
          label={t('add.menu', { place })}
          align="start"
          onCloseAutoFocus={(event) => {
            if (!added.current) return;
            added.current = false;
            event.preventDefault();
            onAdded();
          }}
          trigger={
            <Button
              variant="outline"
              size="icon"
              aria-label={t('add.open', { place })}
              className={round}
            >
              <Plus aria-hidden="true" />
            </Button>
          }
          items={(['actions', 'waiting', 'ways'] as const).map((group) => ({
            group: t(`add.groups.${group}`),
            items: STEP_GROUPS[group].map((type) => {
              const Icon = ICONS[type];
              return {
                id: type,
                label: t(`types.${type}`),
                icon: <Icon aria-hidden="true" />,
                disabled: !canInsert(definition, slot, type),
                onSelect: () => {
                  added.current = true;
                  onAdd(slot, type);
                },
              };
            }),
          }))}
        />
      ) : (
        <Button
          variant="outline"
          size="icon"
          disabled={!fits}
          aria-label={t('move.here', { place })}
          className={round}
          onClick={() => moving !== null && onMove(moving, slot)}
        >
          <Plus aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

const FINE_POINTER = '(pointer: fine)';
function watchPointer(changed: () => void) {
  const query = window.matchMedia(FINE_POINTER);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}
/** Steps are dragged with a mouse; a finger scrolls the canvas, and moves steps with "Przenieś". */
const useFinePointer = () =>
  useSyncExternalStore(
    watchPointer,
    () => window.matchMedia(FINE_POINTER).matches,
    () => false,
  );

function ZoomControls() {
  const t = useTranslations('web.funnels.editor.zoom');
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const button = (label: string, icon: ReactNode, onClick: () => void, disabled = false) => (
    <Button variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick}>
      {icon}
    </Button>
  );
  return (
    <div
      role="group"
      aria-label={t('label')}
      className="absolute top-3 left-3 z-10 flex items-center rounded-lg border border-border bg-surface shadow-sm"
    >
      {button(
        t('out'),
        <Minus aria-hidden="true" />,
        () => void flow.zoomTo(Math.max(ZOOM.min, zoom / ZOOM.step)),
        zoom <= ZOOM.min,
      )}
      <span className="w-12 text-center font-mono text-xs tabular-nums">
        {t('value', { percent: Math.round(zoom * 100) })}
      </span>
      {button(
        t('in'),
        <Plus aria-hidden="true" />,
        () => void flow.zoomTo(Math.min(ZOOM.max, zoom * ZOOM.step)),
        zoom >= ZOOM.max,
      )}
      {button(
        t('fit'),
        <Maximize aria-hidden="true" />,
        () => void flow.fitView({ padding: '32px' }),
      )}
    </div>
  );
}

function Canvas(props: CanvasProps) {
  const { definition, selected, moving, onMove, onSelect } = props;
  const t = useTranslations('web.funnels.editor');
  const flow = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);
  const fine = useFinePointer();
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const { nodes: placed, edges: lines } = useMemo(() => funnelLayout(definition), [definition]);
  const carried = drag?.id ?? moving;

  /** The free places a dragged step may land in, and the nearest of them. */
  function landing(id: string, at: { x: number; y: number }): Slot | null {
    const places = placed.flatMap((node) =>
      node.kind === 'plus' && canMove(definition, id, node.slot) ? [node] : [],
    );
    return nearestPlus(at, places)?.slot ?? null;
  }
  const target = drag && landing(drag.id, drag);

  const nodes = useMemo(
    () =>
      placed.map((layout): CanvasNode => {
        const size = SIZES[layout.kind];
        const dragged = layout.kind === 'step' && layout.step.id === drag?.id;
        const middle = { x: size.width / 2, width: 1, height: 1 };
        return {
          id: layout.id,
          type: 'canvas',
          position: dragged ? { x: drag.x, y: drag.y } : { x: layout.x, y: layout.y },
          data: { layout },
          ...size,
          // Sizes are fixed, so nothing waits to be measured and the server draws the same.
          measured: size,
          handles: [
            { type: 'target', position: Position.Top, y: 0, ...middle },
            { type: 'source', position: Position.Bottom, y: size.height, ...middle },
          ],
          draggable: fine && layout.kind === 'step' && moving === null,
          style: { pointerEvents: 'all' },
          zIndex: dragged ? 10 : 0,
        };
      }),
    [placed, drag, fine, moving],
  );
  const edges = useMemo(
    () =>
      lines.map(({ source, target: to }): Edge => ({
        id: `${source}>${to}`,
        source,
        target: to,
        type: 'elbow',
        focusable: false,
        selectable: false,
        style: { stroke: 'var(--border-strong)', strokeWidth: 1.5 },
      })),
    [lines],
  );

  /** Brings a node into view, as the canvas has no scroll of its own. */
  const reveal = useCallback(
    (element: Element | null | undefined) => {
      const box = element?.getBoundingClientRect();
      const view = frame.current?.getBoundingClientRect();
      if (!box || !view) return;
      const inside =
        box.top >= view.top &&
        box.bottom <= view.bottom &&
        box.left >= view.left &&
        box.right <= view.right;
      if (inside) return;
      const centre = flow.screenToFlowPosition({
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
      });
      void flow.setCenter(centre.x, centre.y, { zoom: flow.getZoom() });
    },
    [flow],
  );
  // The selected step stays in view when its settings take a part of the screen, and when it is new.
  useEffect(() => {
    const view = frame.current;
    if (selected === null || !view) return;
    const show = () =>
      reveal(
        view.querySelector(
          `[data-funnel-node="${selected === ENTRY_NODE ? ENTRY_NODE : stepNode(selected)}"]`,
        ),
      );
    // It answers at once, and again whenever the canvas changes its size.
    const observer = new ResizeObserver(show);
    observer.observe(view);
    return () => observer.disconnect();
  }, [selected, reveal]);

  /** The same for what the keyboard reaches; a click never moves the canvas from under the pointer. */
  function follow(event: FocusEvent<HTMLElement>) {
    if (event.target.matches(':focus-visible')) reveal(event.target.closest('.react-flow__node'));
  }

  return (
    <CanvasContext value={{ ...props, carried, target }}>
      <div ref={frame} onFocus={follow} className="relative isolate min-h-0 min-w-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onInit={() => {
            // The entry in the middle of the top, at its real size.
            const entry = placed[0];
            const width = frame.current?.clientWidth ?? 0;
            if (entry) {
              void flow.setViewport({
                x: width / 2 - entry.x - NODE_WIDTH / 2,
                y: 72,
                zoom: 1,
              });
            }
          }}
          onNodeDrag={(_event, node) => {
            const { layout } = node.data;
            if (layout.kind === 'step') setDrag({ id: layout.step.id, ...node.position });
          }}
          onNodeDragStop={(_event, node) => {
            setDrag(null);
            const layout = node.data.layout;
            const slot = layout.kind === 'step' ? landing(layout.step.id, node.position) : null;
            if (layout.kind === 'step' && slot) onMove(layout.step.id, slot);
          }}
          onPaneClick={() => onSelect(null)}
          nodesFocusable={false}
          edgesFocusable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodeDragThreshold={6}
          zoomOnDoubleClick={false}
          panOnScroll
          minZoom={ZOOM.min}
          maxZoom={ZOOM.max}
          // The keyboard belongs to the buttons on the canvas.
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          panActivationKeyCode={null}
          forceColorMode="light"
          className="[&_.react-flow\_\_attribution]:!bg-surface [&_.react-flow\_\_attribution_a]:inline-block [&_.react-flow\_\_attribution_a]:min-h-6 [&_.react-flow\_\_attribution_a]:leading-6 [&_.react-flow\_\_attribution_a]:!text-text-secondary"
          aria-label={t('canvas')}
        />
        <ZoomControls />
        {definition.steps.length >= FUNNEL_STEPS_MAX ? (
          <p
            role="status"
            className="absolute top-3 right-3 z-10 rounded-lg bg-info-background px-3 py-2 text-sm text-info-foreground"
          >
            {t('full', { max: FUNNEL_STEPS_MAX })}
          </p>
        ) : null}
      </div>
    </CanvasContext>
  );
}

/**
 * The funnel as a tree drawn from its definition (ADR 0050): React Flow pans, zooms and drags; where a step stands
 * always follows from the steps, so a dragged one lands on a "+" or goes back.
 */
export function FunnelCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
