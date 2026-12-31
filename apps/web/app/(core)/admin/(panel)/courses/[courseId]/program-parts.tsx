'use client';

import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, type SortingStrategy } from '@dnd-kit/sortable';
import type { LessonSummary, ModuleDetail } from '@openeduro/courses';
import { Button, cn, Link } from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import type { CSSProperties, Ref, RefObject } from 'react';
import {
  lessonStep,
  moduleStep,
  releaseMarker,
  type Direction,
  type LessonPlace,
} from '../../../../../../lib/course-forms';
import { LessonDialog } from './lesson-dialog';
import { ModuleDialog } from './module-dialog';

/** What a draggable or a drop target is, on its dnd-kit `data`. */
export type DragData =
  | { type: 'module'; moduleId: string }
  | { type: 'lesson'; lessonId: string; moduleId: string }
  | { type: 'lessons'; moduleId: string };

/** A change of order: shown at once, then saved; the server's answer replaces it. */
export type Move =
  | { type: 'module'; id: string; index: number }
  | { type: 'lesson'; id: string; place: LessonPlace };

/** Shows, announces and saves a move; `focus` keeps the focus on the moved item's ↑ or ↓. */
type Commit = (move: Move, focus: Direction) => void;

/**
 * Lessons are not displaced while one is dragged: the program shows the dragged lesson where it would go (see
 * `hoverPlace`), so what is shown is what is saved.
 */
const stayInPlace: SortingStrategy = () => null;

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** The move of a sortable item, without dnd-kit's utilities package. */
export function sortableStyle(
  transform: { x: number; y: number } | null,
  transition: string | undefined,
): CSSProperties {
  return {
    transform: transform
      ? `translate3d(${Math.round(transform.x)}px, ${Math.round(transform.y)}px, 0)`
      : undefined,
    transition,
  };
}

/**
 * The ⋮⋮ handle: pointer and touch only, hidden from assistive technology, because ↑ ↓ do the same by keyboard
 * (CLAUDE.md invariant 12).
 */
export function DragHandle({
  handleRef,
  listeners,
}: {
  handleRef: Ref<HTMLSpanElement>;
  listeners: ReturnType<typeof useSortable>['listeners'];
}) {
  const t = useTranslations('web.courses.program');
  return (
    <span
      ref={handleRef}
      {...listeners}
      data-drag-handle=""
      aria-hidden="true"
      title={t('dragHandle')}
      className="cursor-grab touch-none px-1 text-text-secondary select-none active:cursor-grabbing"
    >
      ⋮⋮
    </span>
  );
}

export function MoveButtons({
  id,
  title,
  canMove,
  onMove,
}: {
  id: string;
  title: string;
  canMove: Record<Direction, boolean>;
  onMove: (direction: Direction) => void;
}) {
  const t = useTranslations('web.courses.program');
  return (
    <span className="flex shrink-0 gap-1">
      {(['up', 'down'] as const).map((direction) => (
        <Button
          key={direction}
          variant="ghost"
          size="icon"
          className="size-8"
          data-move={`${id}:${direction}`}
          aria-label={t(direction === 'up' ? 'moveUp' : 'moveDown', { title })}
          disabled={!canMove[direction]}
          onClick={() => onMove(direction)}
        >
          <span aria-hidden="true">{direction === 'up' ? '↑' : '↓'}</span>
        </Button>
      ))}
    </span>
  );
}

/** A module of the program with its lessons: draggable, with ↑ ↓, "Edytuj moduł" and "+ Dodaj lekcję". */
export function ModuleSection({
  courseId,
  module,
  modules,
  quizQuestions,
  onMove,
  fallbackFocus,
}: {
  courseId: string;
  module: ModuleDetail;
  modules: readonly ModuleDetail[];
  /** How many questions each quiz asks, by lesson; none for a quiz without questions. */
  quizQuestions: Readonly<Record<string, number>>;
  onMove: Commit;
  /** Takes the focus when this module is deleted from its dialog. */
  fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.courses.program');
  const sortable = useSortable({
    id: `module:${module.id}`,
    data: { type: 'module', moduleId: module.id } satisfies DragData,
  });
  const area = useDroppable({
    id: `lessons:${module.id}`,
    data: { type: 'lessons', moduleId: module.id } satisfies DragData,
  });
  const headingId = `module-${module.id}`;
  const step = (direction: Direction) => moduleStep(modules, module.id, direction);
  return (
    <section
      ref={sortable.setNodeRef}
      aria-labelledby={headingId}
      style={sortableStyle(sortable.transform, sortable.transition)}
      className={cn(
        'rounded-lg border border-border bg-surface',
        sortable.isDragging && 'opacity-50',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <DragHandle handleRef={sortable.setActivatorNodeRef} listeners={sortable.listeners} />
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="font-semibold text-pretty">
            {module.title}
          </h2>
          {module.releaseAfterDays !== null ? (
            <p className="text-sm text-text-secondary">
              {t('moduleRelease', { days: module.releaseAfterDays })}
            </p>
          ) : null}
        </div>
        <MoveButtons
          id={module.id}
          title={module.title}
          canMove={{ up: step('up') !== null, down: step('down') !== null }}
          onMove={(direction) => {
            const index = step(direction);
            if (index !== null) {
              onMove({ type: 'module', id: module.id, index }, direction);
            }
          }}
        />
        <ModuleDialog
          courseId={courseId}
          module={module}
          modules={modules}
          fallbackFocus={fallbackFocus}
          trigger={
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('editModuleLabel', { title: module.title })}
            >
              {t('editModule')}
            </Button>
          }
        />
      </div>
      <div ref={area.setNodeRef} className="min-h-12 py-1">
        <SortableContext
          items={module.lessons.map((lesson) => `lesson:${lesson.id}`)}
          strategy={stayInPlace}
        >
          {module.lessons.length > 0 ? (
            <ul aria-label={t('lessonsOf', { title: module.title })}>
              {module.lessons.map((lesson) => (
                <LessonRow
                  key={lesson.id}
                  courseId={courseId}
                  moduleId={module.id}
                  lesson={lesson}
                  questions={quizQuestions[lesson.id] ?? 0}
                  modules={modules}
                  onMove={onMove}
                />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-sm text-text-secondary">{t('noLessons')}</p>
          )}
        </SortableContext>
      </div>
      <div className="border-t border-border px-4 py-2">
        <LessonDialog
          courseId={courseId}
          moduleId={module.id}
          trigger={
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('addLessonLabel', { title: module.title })}
            >
              {t('addLesson')}
            </Button>
          }
        />
      </div>
    </section>
  );
}

function LessonRow({
  courseId,
  moduleId,
  lesson,
  questions,
  modules,
  onMove,
}: {
  courseId: string;
  moduleId: string;
  lesson: LessonSummary;
  /** Of a quiz. */
  questions: number;
  modules: readonly ModuleDetail[];
  onMove: Commit;
}) {
  const t = useTranslations('web.courses.program');
  const format = useFormatter();
  const sortable = useSortable({
    id: `lesson:${lesson.id}`,
    data: { type: 'lesson', lessonId: lesson.id, moduleId } satisfies DragData,
  });
  const marker = releaseMarker(lesson);
  const name = t(`kinds.${lesson.kind}`);
  const kind = lesson.kind === 'quiz' ? t('quizMeta', { kind: name, count: questions }) : name;
  const release =
    marker?.kind === 'days'
      ? t('releaseDays', { days: marker.days })
      : marker?.kind === 'date'
        ? t('releaseDate', {
            // A calendar date: formatted as it is, whatever the time zone.
            date: format.dateTime(new Date(`${marker.date}T00:00:00Z`), {
              dateStyle: 'medium',
              timeZone: 'UTC',
            }),
          })
        : null;
  const step = (direction: Direction) => lessonStep(modules, lesson.id, direction);
  return (
    <li
      ref={sortable.setNodeRef}
      style={sortableStyle(sortable.transform, sortable.transition)}
      className={cn(
        'flex items-center gap-2 bg-surface px-4 py-1',
        sortable.isDragging && 'opacity-50',
      )}
    >
      <DragHandle handleRef={sortable.setActivatorNodeRef} listeners={sortable.listeners} />
      <Link
        href={`/admin/courses/${courseId}/lessons/${lesson.id}`}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-muted',
          focusRing,
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-xs font-semibold text-accent-foreground"
        >
          {t(`kindLetters.${lesson.kind}`)}
        </span>
        <span className="min-w-0 flex-1 truncate">{lesson.title}</span>
        <span className="shrink-0 text-sm text-text-secondary">
          {release ? t('lessonMeta', { kind, release }) : kind}
        </span>
      </Link>
      <MoveButtons
        id={lesson.id}
        title={lesson.title}
        canMove={{ up: step('up') !== null, down: step('down') !== null }}
        onMove={(direction) => {
          const place = step(direction);
          if (place) onMove({ type: 'lesson', id: lesson.id, place }, direction);
        }}
      />
    </li>
  );
}
