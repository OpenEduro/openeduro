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
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { CourseDetail, ModuleDetail } from '@openeduro/courses';
import { Button, EmptyState, useSnackbar } from '@openeduro/ui';
import { ListTree } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type RefObject,
} from 'react';
import {
  movedLesson,
  movedModule,
  type Direction,
  type LessonPlace,
} from '../../../../../lib/course-forms';
import { moveLessonAction, moveModuleAction } from '../actions';
import { CourseHeader } from './course-header';
import { ModuleDialog } from './module-dialog';
import { ModuleSection, type DragData } from './program-parts';

/** A change of order: shown at once, then saved; the server's answer replaces it. */
type Move =
  | { type: 'module'; id: string; index: number }
  | { type: 'lesson'; id: string; place: LessonPlace };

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

/** How long the focus is kept on a moved control while the server answers. */
const FOCUS_HOLD_MS = 1000;
/** After a dialog closes, Radix returns the focus first; then a lost focus goes to "+ Moduł". */
const FOCUS_RESTORE_DELAY_MS = 50;

/**
 * Mockup `CourseEditor`, tab "Program": the modules and their lessons, ordered by dragging or by ↑ ↓ (CLAUDE.md
 * invariant 12). The order is saved at once; a failure says so and shows the saved order again.
 */
export function ProgramEditor({ course }: { course: CourseDetail }) {
  const t = useTranslations('web.courses.program');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [saving, startTransition] = useTransition();
  const [shown, addMove] = useOptimistic(course.modules, applyMove);
  const [dragged, setDraggedState] = useState<ModuleDetail[] | null>(null);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const draggedRef = useRef<ModuleDetail[] | null>(null);
  const focusTarget = useRef<{ id: string; direction: Direction; settled: boolean } | null>(null);
  const addModuleRef = useRef<HTMLButtonElement>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const modules = dragged ?? shown;

  function setDragged(next: ModuleDetail[] | null) {
    draggedRef.current = next;
    setDraggedState(next);
  }

  // ↑ ↓ keep the focus on the moved item's button, also when it changed module (its row is then new); at an end,
  // where that button is off, on the other one.
  useLayoutEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    const active = document.activeElement;
    if (target.settled && active && active !== document.body) return;
    const button = (direction: Direction) =>
      document.querySelector<HTMLButtonElement>(
        `[data-move="${CSS.escape(`${target.id}:${direction}`)}"]`,
      );
    const preferred = button(target.direction);
    const next =
      preferred && !preferred.disabled
        ? preferred
        : button(target.direction === 'up' ? 'down' : 'up');
    next?.focus();
    target.settled = true;
  }, [modules]);

  function commit(move: Move, focus?: { id: string; direction: Direction }) {
    const target = focus ? { ...focus, settled: false } : null;
    focusTarget.current = target;
    startTransition(async () => {
      addMove(move);
      const result = await (
        move.type === 'module'
          ? moveModuleAction(move.id, move.index)
          : moveLessonAction(move.id, move.place)
      ).catch(() => null);
      if (!result?.ok) {
        snackbar.show(t('orderFailed'));
        router.refresh();
      }
      setTimeout(() => {
        if (focusTarget.current === target) focusTarget.current = null;
      }, FOCUS_HOLD_MS);
    });
  }

  function restoreFocus() {
    setTimeout(() => {
      const active = document.activeElement;
      if (!active || active === document.body) addModuleRef.current?.focus();
    }, FOCUS_RESTORE_DELAY_MS);
  }

  function onDragStart({ active }: DragStartEvent) {
    focusTarget.current = null;
    setActiveId(active.id);
    setDragged(shown);
  }

  // A lesson dragged into another module moves there at once, so that module makes room for it.
  function onDragOver({ active, over }: DragOverEvent) {
    const data = dataOf(active);
    const current = draggedRef.current;
    if (!over || data?.type !== 'lesson' || !current) return;
    const from = moduleOfLesson(current, data.lessonId);
    const overData = dataOf(over);
    const targetId =
      overData?.type === 'lesson'
        ? moduleOfLesson(current, overData.lessonId)?.id
        : overData?.type === 'lessons'
          ? overData.moduleId
          : undefined;
    const target = current.find((module) => module.id === targetId);
    if (!from || !target || from.id === target.id) return;
    let index = target.lessons.length;
    if (overData?.type === 'lesson') {
      const below =
        (active.rect.current.translated?.top ?? 0) > over.rect.top + over.rect.height / 2;
      index =
        target.lessons.findIndex((lesson) => lesson.id === overData.lessonId) + (below ? 1 : 0);
    }
    setDragged(movedLesson(current, data.lessonId, { moduleId: target.id, index }));
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const current = draggedRef.current;
    const data = dataOf(active);
    setActiveId(null);
    setDragged(null);
    if (!current || !over || !data) return;
    const overData = dataOf(over);
    if (data.type === 'module') {
      if (overData?.type !== 'module') return;
      const index = current.findIndex((module) => module.id === overData.moduleId);
      if (index < 0 || index === shown.findIndex((module) => module.id === data.moduleId)) return;
      commit({ type: 'module', id: data.moduleId, index });
      return;
    }
    if (data.type !== 'lesson') return;
    const module = moduleOfLesson(current, data.lessonId);
    if (!module) return;
    const overIndex =
      overData?.type === 'lesson'
        ? module.lessons.findIndex((lesson) => lesson.id === overData.lessonId)
        : -1;
    const place = {
      moduleId: module.id,
      index:
        overIndex >= 0
          ? overIndex
          : module.lessons.findIndex((lesson) => lesson.id === data.lessonId),
    };
    const before = placeOf(shown, data.lessonId);
    if (before?.moduleId === place.moduleId && before.index === place.index) return;
    commit({ type: 'lesson', id: data.lessonId, place });
  }

  function onDragCancel() {
    setActiveId(null);
    setDragged(null);
  }

  const titleOf = (id: UniqueIdentifier | undefined): string => {
    const [type, key] = String(id ?? '').split(':');
    if (type === 'lesson') {
      return (
        modules.flatMap((module) => module.lessons).find((lesson) => lesson.id === key)?.title ?? ''
      );
    }
    return modules.find((module) => module.id === key)?.title ?? '';
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('drag.start', { title: titleOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t('drag.over', { title: titleOf(active.id), target: titleOf(over.id) })
        : t('drag.outside', { title: titleOf(active.id) }),
    onDragEnd: ({ active }) => t('drag.end', { title: titleOf(active.id) }),
    onDragCancel: ({ active }) => t('drag.cancel', { title: titleOf(active.id) }),
  };

  const addModule = (ref?: RefObject<HTMLButtonElement | null>, label = t('addModule')) => (
    <ModuleDialog
      courseId={course.id}
      modules={modules}
      onDone={restoreFocus}
      trigger={
        <Button ref={ref} variant={ref ? 'outline' : 'primary'}>
          {label}
        </Button>
      }
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <CourseHeader course={course} tab="program" actions={addModule(addModuleRef)} />
      {modules.length === 0 ? (
        <EmptyState
          icon={<ListTree />}
          title={t('empty')}
          description={t('emptyDescription')}
          action={addModule(undefined, t('emptyAction'))}
        />
      ) : (
        <>
          <p className="max-w-3xl text-sm text-text-secondary">{t('help')}</p>
          <DndContext
            id="course-program"
            sensors={sensors}
            collisionDetection={collisions}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
            accessibility={{
              announcements,
              screenReaderInstructions: { draggable: t('drag.instructions') },
            }}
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
                    onMove={commit}
                    onModuleDone={restoreFocus}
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
