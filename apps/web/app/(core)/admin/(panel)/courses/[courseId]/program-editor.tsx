'use client';

import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { CourseDetail, ModuleDetail } from '@openeduro/courses';
import { Button, EmptyState, useSnackbar } from '@openeduro/ui';
import { ListTree } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import {
  hoverPlace,
  movedLesson,
  movedModule,
  type Direction,
  type HoverTarget,
  type LessonPlace,
} from '../../../../../../lib/course-forms';
import { moveLessonAction, moveModuleAction } from '../actions';
import { CourseHeader } from './course-header';
import { ModuleDialog } from './module-dialog';
import { ModuleSection, type DragData, type Move } from './program-parts';

function applyMove(modules: ModuleDetail[], move: Move): ModuleDetail[] {
  return move.type === 'module'
    ? movedModule(modules, move.id, move.index)
    : movedLesson(modules, move.id, move.place);
}

function dataOf(item: { data: { current?: unknown } } | undefined | null): DragData | undefined {
  return item?.data.current as DragData | undefined;
}

function moduleOfLesson(modules: readonly ModuleDetail[], lessonId: string) {
  return modules.find((module) => module.lessons.some((lesson) => lesson.id === lessonId));
}

function placeOf(modules: readonly ModuleDetail[], lessonId: string): LessonPlace | undefined {
  const module = moduleOfLesson(modules, lessonId);
  return module
    ? { moduleId: module.id, index: module.lessons.findIndex((lesson) => lesson.id === lessonId) }
    : undefined;
}

/** Where an item is shown, as a comparable key: the module index, or the lesson's module and index. */
function positionOf(modules: readonly ModuleDetail[], kind: Move['type'], id: string): string {
  if (kind === 'module') return String(modules.findIndex((module) => module.id === id));
  const place = placeOf(modules, id);
  return place ? `${place.moduleId}:${place.index}` : '';
}

/** A request to focus a moved item's ↑ or ↓ once it is shown at `position` (its row may be new by then). */
interface FocusRequest {
  kind: Move['type'];
  id: string;
  direction: Direction;
  position: string;
}

/**
 * Modules collide with modules. A lesson first finds the module whose lesson area the pointer is in (or the
 * nearest), then the nearest lesson there; an empty module's area takes it as it is.
 */
const collisions: CollisionDetection = (args) => {
  const containers = args.droppableContainers;
  if (dataOf(args.active)?.type === 'module') {
    return closestCenter({
      ...args,
      droppableContainers: containers.filter((item) => dataOf(item)?.type === 'module'),
    });
  }
  const areas = containers.filter((item) => dataOf(item)?.type === 'lessons');
  const inside = pointerWithin({ ...args, droppableContainers: areas });
  const area = (
    inside.length > 0 ? inside : closestCenter({ ...args, droppableContainers: areas })
  )[0];
  if (!area) return [];
  const moduleId = dataOf(areas.find((item) => item.id === area.id))?.moduleId;
  const lessons = containers.filter((item) => {
    const data = dataOf(item);
    return data?.type === 'lesson' && data.moduleId === moduleId;
  });
  return lessons.length > 0 ? closestCenter({ ...args, droppableContainers: lessons }) : [area];
};

/**
 * dnd-kit's own announcements and instructions are English and describe its keyboard dragging, which the program
 * does not use: the handles are pointer-only and hidden, ↑ ↓ are the keyboard way, and the program announces every
 * move itself.
 */
const SILENT: Announcements = {
  onDragStart: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

/**
 * Mockup `CourseEditor`, tab "Program": the modules and their lessons, ordered by dragging or by ↑ ↓ (CLAUDE.md
 * invariant 12). A move is shown and announced at once and saved in order, one after another; after a failure the
 * moves still waiting are dropped, the saved order is shown again and a snackbar says so.
 */
export function ProgramEditor({
  course,
  quizQuestions,
}: {
  course: CourseDetail;
  /** How many questions each quiz asks, by lesson. */
  quizQuestions: Readonly<Record<string, number>>;
}) {
  const t = useTranslations('web.courses.program');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [saving, startTransition] = useTransition();
  const [shown, addMove] = useOptimistic(course.modules, applyMove);
  const [dragged, setDraggedState] = useState<ModuleDetail[] | null>(null);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const draggedRef = useRef<ModuleDetail[] | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Bumped by a failed save: moves queued before it belong to an order that is no longer shown.
  const generation = useRef(0);
  const addModuleRef = useRef<HTMLButtonElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const modules = dragged ?? shown;

  function setDragged(next: ModuleDetail[] | null) {
    draggedRef.current = next;
    setDraggedState(next);
  }

  // The moved item's button takes the focus once the item is shown in its new place (a lesson that changed module
  // has a new row); at an end, where that button is off, the other one does.
  useLayoutEffect(() => {
    if (!focusRequest) return;
    if (positionOf(modules, focusRequest.kind, focusRequest.id) !== focusRequest.position) return;
    const button = (direction: Direction) =>
      document.querySelector<HTMLButtonElement>(
        `[data-move="${CSS.escape(`${focusRequest.id}:${direction}`)}"]`,
      );
    const preferred = button(focusRequest.direction);
    const next =
      preferred && !preferred.disabled
        ? preferred
        : button(focusRequest.direction === 'up' ? 'down' : 'up');
    next?.focus();
    setFocusRequest(null);
  }, [focusRequest, modules]);

  function describe(after: readonly ModuleDetail[], move: Move): string {
    if (move.type === 'module') {
      const index = after.findIndex((module) => module.id === move.id);
      return t('movedModule', {
        title: after[index]?.title ?? '',
        position: index + 1,
        count: after.length,
      });
    }
    const module = after.find((item) => item.id === move.place.moduleId);
    const index = module?.lessons.findIndex((lesson) => lesson.id === move.id) ?? -1;
    return t('moved', {
      title: module?.lessons[index]?.title ?? '',
      position: index + 1,
      count: module?.lessons.length ?? 0,
      module: module?.title ?? '',
    });
  }

  function commit(move: Move, focus?: Direction) {
    const after = applyMove(shown, move);
    setAnnouncement(describe(after, move));
    if (focus) {
      setFocusRequest({
        kind: move.type,
        id: move.id,
        direction: focus,
        position: positionOf(after, move.type, move.id),
      });
    }
    const turnOf = generation.current;
    startTransition(async () => {
      addMove(move);
      const turn = queue.current.then(async () => {
        if (generation.current !== turnOf) return;
        const result = await (
          move.type === 'module'
            ? moveModuleAction(move.id, move.index)
            : moveLessonAction(move.id, move.place)
        ).catch(() => null);
        if (result?.ok) return;
        generation.current += 1;
        snackbar.show(t('orderFailed'));
        router.refresh();
      });
      queue.current = turn;
      await turn;
    });
  }

  function onDragStart({ active }: DragStartEvent) {
    setActiveId(active.id);
    setDragged(shown);
  }

  // A dragged lesson is shown where it would go at every step, within its module and across modules, so the place
  // it is dropped at is the place that is saved.
  function onDragMove({ active, over }: DragMoveEvent) {
    const data = dataOf(active);
    const current = draggedRef.current;
    if (!over || data?.type !== 'lesson' || !current) return;
    const overData = dataOf(over);
    const rect = active.rect.current.translated;
    const target: HoverTarget | null =
      overData?.type === 'lesson'
        ? {
            lessonId: overData.lessonId,
            below: rect ? rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2 : false,
          }
        : overData?.type === 'lessons'
          ? { moduleId: overData.moduleId }
          : null;
    const place = target ? hoverPlace(current, data.lessonId, target) : null;
    if (place) setDragged(movedLesson(current, data.lessonId, place));
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const current = draggedRef.current;
    const data = dataOf(active);
    setActiveId(null);
    setDragged(null);
    if (!current || !data) return;
    if (data.type === 'module') {
      const overData = dataOf(over);
      if (overData?.type !== 'module') return;
      const index = current.findIndex((module) => module.id === overData.moduleId);
      if (index < 0 || index === shown.findIndex((module) => module.id === data.moduleId)) return;
      commit({ type: 'module', id: data.moduleId, index });
      return;
    }
    if (data.type !== 'lesson') return;
    const place = placeOf(current, data.lessonId);
    const before = placeOf(shown, data.lessonId);
    if (!place || (before?.moduleId === place.moduleId && before.index === place.index)) return;
    commit({ type: 'lesson', id: data.lessonId, place });
  }

  function onDragCancel() {
    setActiveId(null);
    setDragged(null);
  }

  const titleOf = (id: UniqueIdentifier): string => {
    const [type, key] = String(id).split(':');
    if (type === 'lesson') {
      return (
        modules.flatMap((module) => module.lessons).find((lesson) => lesson.id === key)?.title ?? ''
      );
    }
    return modules.find((module) => module.id === key)?.title ?? '';
  };

  return (
    <div className="flex flex-col gap-6">
      <CourseHeader
        course={course}
        tab="program"
        actions={
          <ModuleDialog
            courseId={course.id}
            modules={modules}
            fallbackFocus={addModuleRef}
            trigger={
              <Button ref={addModuleRef} variant="outline">
                {t('addModule')}
              </Button>
            }
          />
        }
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {modules.length === 0 ? (
        <EmptyState
          icon={<ListTree />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={
            <ModuleDialog
              courseId={course.id}
              modules={modules}
              fallbackFocus={addModuleRef}
              triggerStays={false}
              trigger={<Button>{t('emptyAction')}</Button>}
            />
          }
        />
      ) : (
        <>
          <p className="text-sm text-text-secondary">{t('help')}</p>
          <DndContext
            id="course-program"
            sensors={sensors}
            collisionDetection={collisions}
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
            accessibility={{ announcements: SILENT, screenReaderInstructions: { draggable: '' } }}
          >
            <SortableContext
              items={modules.map((module) => `module:${module.id}`)}
              strategy={verticalListSortingStrategy}
            >
              {/* Busy while a new order is being saved. */}
              <div className="flex flex-col gap-4" aria-busy={saving || undefined}>
                {modules.map((module) => (
                  <ModuleSection
                    key={module.id}
                    courseId={course.id}
                    module={module}
                    modules={modules}
                    quizQuestions={quizQuestions}
                    onMove={commit}
                    fallbackFocus={addModuleRef}
                  />
                ))}
              </div>
            </SortableContext>
            <DragOverlay>
              {activeId ? (
                <div className="rounded-lg border border-border bg-surface-elevated px-4 py-3 font-medium shadow-lg">
                  {titleOf(activeId)}
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        </>
      )}
    </div>
  );
}
