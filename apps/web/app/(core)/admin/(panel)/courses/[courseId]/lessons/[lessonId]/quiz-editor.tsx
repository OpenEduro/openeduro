'use client';

import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { LessonDetail } from '@openeduro/courses';
import type { QuizDetail } from '@openeduro/quizzes';
import { QUESTIONS_MAX, shownCount } from '@openeduro/quizzes/rules';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  cn,
  EmptyState,
  FormField,
  FullScreenEditor,
  Input,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { Eye, ListChecks, Pencil } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import {
  lessonErrors,
  lessonValues,
  movedModule,
  moduleStep,
  type Direction,
  type FieldErrors,
} from '../../../../../../../../lib/course-forms';
import {
  hasQuizErrors,
  newQuestion,
  quizDraft,
  quizErrors,
  quizPayload,
  type QuestionDraft,
  type QuizDraft,
  type QuizErrors,
  type SettingField,
  type SettingsDraft,
} from '../../../../../../../../lib/quiz-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { useLeaveWarning } from '../../../../../media-ui';
import { DragHandle, MoveButtons, sortableStyle } from '../../program-parts';
import { DeleteLesson } from './lesson-editor';
import { QuestionForm, useQuizErrorText } from './question-form';
import { saveQuizAction, type SaveQuizResult } from './quiz-actions';
import { QuizPreview } from './quiz-preview';
import {
  EditorState,
  LeaveDialog,
  LessonNameField,
  PlaceCard,
  lessonFields,
  type LessonFields,
} from './task-editor-parts';

const newId = () => crypto.randomUUID();
const NO_ERRORS: QuizErrors = { settings: {}, questions: {} };

/**
 * Mockup `QuizEditor` (ADR 0055): the questions, ordered by dragging or ↑ ↓, beside the chosen one, the quiz's
 * settings and its place in the program. Everything is saved at once from the top bar; "Podgląd jako kursant" tries
 * the quiz out, saved or not. X returns to the program and asks first about unsaved changes.
 */
export function QuizEditor({ lesson, quiz }: { lesson: LessonDetail; quiz: QuizDetail | null }) {
  const t = useTranslations('web.quizEditor');
  const tLesson = useTranslations('web.courses.lesson');
  const router = useRouter();
  const formId = `${useId()}-form`;
  const programPath = `/admin/courses/${lesson.courseId}`;
  const [draft, setDraft] = useState<QuizDraft>(() => quizDraft(quiz, newId));
  const [place, setPlace] = useState<LessonFields>(() => lessonFields(lessonValues(lesson)));
  const [revision, setRevision] = useState(quiz?.revision ?? 0);
  const [selectedId, setSelectedId] = useState(draft.questions[0]?.id);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<(SaveQuizResult & { ok: false })['notice'] | 'empty'>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [preview, setPreview] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const leaveFocusRef = useRef<HTMLElement | null>(null);

  // What is on the server; the same text means nothing to save.
  const current = JSON.stringify({ draft, place });
  const [savedState, setSavedState] = useState(current);
  const [savedOnce, setSavedOnce] = useState(false);
  const dirty = current !== savedState;
  useLeaveWarning(dirty);

  const { questions, settings } = draft;
  const errors = submitted ? quizErrors(draft) : NO_ERRORS;
  const placeErrors: FieldErrors = submitted
    ? lessonErrors({ ...lessonValues(lesson), ...place })
    : {};
  const index = questions.findIndex(({ id }) => id === selectedId);
  const selected = questions[index];
  const count = shownCount(questions.length, Number(settings.draw) || null);

  // A new question's text takes the focus, and so does the button that adds questions once one is removed.
  const textRef = useRef<HTMLTextAreaElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState<{ on: 'text' | 'add' }>();
  useEffect(() => {
    if (focus) (focus.on === 'text' ? textRef : addRef).current?.focus();
  }, [focus]);

  function setQuestions(next: QuestionDraft[]) {
    setDraft((value) => ({ ...value, questions: next }));
  }

  function add() {
    const question = newQuestion(newId);
    setQuestions([...questions, question]);
    setSelectedId(question.id);
    setNotice(undefined);
    setFocus({ on: 'text' });
  }

  function remove(question: QuestionDraft) {
    const next = questions.filter(({ id }) => id !== question.id);
    setQuestions(next);
    setSelectedId((next[index] ?? next[index - 1])?.id);
    setAnnouncement(t('removed', { title: question.text.trim() || t('untitled') }));
    setFocus({ on: 'add' });
  }

  /** Whether everything is filled in right; if not, the first field to correct takes the focus. */
  function valid(): boolean {
    setSubmitted(true);
    setNotice(undefined);
    if (questions.length === 0) {
      setNotice('empty');
      addRef.current?.focus();
      return false;
    }
    const found = quizErrors(draft);
    const placed = lessonErrors({ ...lessonValues(lesson), ...place });
    if (!hasQuizErrors(found) && Object.keys(placed).length === 0) return true;
    const wrong = questions.find(({ id }) => found.questions[id]);
    if (wrong && !(selectedId && found.questions[selectedId])) setSelectedId(wrong.id);
    focusFirstInvalid();
    return false;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || !valid()) return;
    pendingRef.current = true;
    setPending(true);
    const result = await saveQuizAction(lesson.id, place, {
      revision,
      ...quizPayload(draft),
    }).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setRevision(result.revision);
      setSavedState(current);
      setSavedOnce(true);
      return;
    }
    setNotice(result?.notice ?? 'unexpected');
  }

  function close() {
    if (dirty) {
      leaveFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setLeaving(true);
    } else router.push(programPath);
  }

  return (
    <FullScreenEditor
      title={
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{lesson.title}</span>
          <span className="truncate text-xs font-normal text-text-secondary">
            {t('context', { course: lesson.courseTitle, module: lesson.moduleTitle, count })}
          </span>
        </span>
      }
      closeLabel={tLesson('close')}
      onClose={close}
      actions={
        <>
          <EditorState dirty={dirty} saved={savedOnce} />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (preview) setPreview(false);
              else if (valid()) setPreview(true);
            }}
          >
            {preview ? <Pencil aria-hidden="true" /> : <Eye aria-hidden="true" />}
            <span className="max-sm:sr-only">{t(preview ? 'backToEdit' : 'preview')}</span>
          </Button>
          {preview ? null : (
            <Button type="submit" form={formId} aria-busy={pending || undefined}>
              {t('save')}
            </Button>
          )}
        </>
      }
    >
      {preview ? (
        <QuizPreview {...quizPayload(draft)} />
      ) : (
        <form
          id={formId}
          ref={formRef}
          noValidate
          onSubmit={save}
          className="grid w-full grid-cols-[minmax(0,1fr)] items-start gap-6 p-4 sm:p-8 lg:grid-cols-[24rem_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]"
        >
          {notice ? (
            <Alert tone="error" className="lg:col-span-2">
              {notice === 'empty' ? t('noQuestions') : t(`notices.${notice}`)}
            </Alert>
          ) : null}
          <p role="status" className="sr-only">
            {announcement}
          </p>
          <QuestionList
            questions={questions}
            errors={errors}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onOrder={(next, message) => {
              setQuestions(next);
              setAnnouncement(message);
            }}
            onAdd={add}
            addRef={addRef}
          />
          <div className="min-w-0 lg:col-start-2 lg:row-span-3">
            {selected ? (
              <QuestionForm
                key={selected.id}
                question={selected}
                number={index + 1}
                errors={errors.questions[selected.id] ?? {}}
                textRef={textRef}
                onChange={(next) =>
                  setQuestions(questions.map((each) => (each.id === next.id ? next : each)))
                }
                onRemove={() => remove(selected)}
              />
            ) : (
              <EmptyState
                icon={<ListChecks />}
                title={t('emptyTitle')}
                description={t('emptyText')}
                action={<Button onClick={add}>{t('add')}</Button>}
              />
            )}
          </div>
          <SettingsCard
            settings={settings}
            count={questions.length}
            open={questions.some(({ type }) => type === 'open')}
            errors={errors.settings}
            onChange={(next) =>
              setDraft((value) => ({ ...value, settings: { ...value.settings, ...next } }))
            }
          />
          <PlaceCard
            title={t('lesson')}
            className="lg:col-start-1"
            place={place}
            errors={placeErrors}
            onChange={(next) => setPlace((value) => ({ ...value, ...next }))}
            name={
              <LessonNameField
                label={t('name')}
                value={place.title}
                error={placeErrors.title}
                onChange={(title) => setPlace((value) => ({ ...value, title }))}
              />
            }
          >
            <DeleteLesson lesson={lesson} programPath={programPath} />
          </PlaceCard>
        </form>
      )}
      <LeaveDialog
        open={leaving}
        onOpenChange={setLeaving}
        text={t('leaveText')}
        onLeave={() => router.push(programPath)}
        returnFocus={leaveFocusRef}
      />
    </FullScreenEditor>
  );
}

function QuestionList({
  questions,
  errors,
  selectedId,
  onSelect,
  onOrder,
  onAdd,
  addRef,
}: {
  questions: readonly QuestionDraft[];
  errors: QuizErrors;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  onOrder: (questions: QuestionDraft[], message: string) => void;
  onAdd: () => void;
  addRef: React.Ref<HTMLButtonElement>;
}) {
  const t = useTranslations('web.quizEditor');
  const ids = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  // A moved question's button keeps the focus; at an end, where it is off, the other one takes it.
  const [moved, setMoved] = useState<{ id: string; direction: Direction }>();
  useLayoutEffect(() => {
    if (!moved) return;
    const button = (direction: Direction) =>
      document.querySelector<HTMLButtonElement>(
        `[data-move="${CSS.escape(`${moved.id}:${direction}`)}"]`,
      );
    const preferred = button(moved.direction);
    (preferred && !preferred.disabled
      ? preferred
      : button(moved.direction === 'up' ? 'down' : 'up')
    )?.focus();
  }, [moved]);

  function place(id: string, to: number) {
    const title = questions.find((question) => question.id === id)?.text.trim() || t('untitled');
    onOrder(
      movedModule(questions, id, to),
      t('moved', { title, position: to + 1, count: questions.length }),
    );
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    const to = questions.findIndex(({ id }) => id === over?.id);
    if (to >= 0 && active.id !== over?.id) place(String(active.id), to);
  }

  const full = questions.length >= QUESTIONS_MAX;
  return (
    <Card aria-labelledby={`${ids}-title`} className="lg:col-start-1">
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{t('questions', { count: questions.length })}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {questions.length > 0 ? (
          <>
            <p className="text-sm text-text-secondary">{t('dragHelp')}</p>
            <DndContext
              id="quiz-questions"
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={onDragEnd}
              accessibility={{
                announcements: {
                  onDragStart: () => undefined,
                  onDragOver: () => undefined,
                  onDragEnd: () => undefined,
                  onDragCancel: () => undefined,
                },
                screenReaderInstructions: { draggable: '' },
              }}
            >
              <SortableContext
                items={questions.map(({ id }) => id)}
                strategy={verticalListSortingStrategy}
              >
                <ol aria-label={t('listLabel')} className="flex flex-col gap-1">
                  {questions.map((question, index) => (
                    <QuestionRow
                      key={question.id}
                      question={question}
                      number={index + 1}
                      count={questions.length}
                      selected={question.id === selectedId}
                      wrong={question.id in errors.questions}
                      onSelect={() => onSelect(question.id)}
                      onMove={(direction) => {
                        const to = moduleStep(questions, question.id, direction);
                        if (to === null) return;
                        place(question.id, to);
                        setMoved({ id: question.id, direction });
                      }}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          </>
        ) : null}
        <div>
          <Button ref={addRef} variant="outline" size="sm" disabled={full} onClick={onAdd}>
            {t('add')}
          </Button>
        </div>
        {full ? (
          <p className="text-sm text-text-secondary">{t('full', { max: QUESTIONS_MAX })}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function QuestionRow({
  question,
  number,
  count,
  selected,
  wrong,
  onSelect,
  onMove,
}: {
  question: QuestionDraft;
  number: number;
  count: number;
  selected: boolean;
  wrong: boolean;
  onSelect: () => void;
  onMove: (direction: Direction) => void;
}) {
  const t = useTranslations('web.quizEditor');
  const sortable = useSortable({ id: question.id });
  const title = question.text.trim() || t('untitled');
  return (
    <li
      ref={sortable.setNodeRef}
      style={sortableStyle(sortable.transform, sortable.transition)}
      className={cn(
        'flex items-center gap-1 rounded-md bg-surface',
        selected && 'bg-accent text-accent-foreground',
        sortable.isDragging && 'relative z-10 opacity-60',
      )}
    >
      <DragHandle handleRef={sortable.setActivatorNodeRef} listeners={sortable.listeners} />
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={onSelect}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          selected ? 'font-semibold' : 'hover:bg-surface-muted',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{`${number}. ${title}`}</span>
        {wrong ? <Badge variant="danger">{t('hasErrors')}</Badge> : null}
      </button>
      <MoveButtons
        id={question.id}
        title={title}
        canMove={{ up: number > 1, down: number < count }}
        onMove={onMove}
      />
    </li>
  );
}

function SettingsCard({
  settings,
  count,
  open,
  errors,
  onChange,
}: {
  settings: SettingsDraft;
  count: number;
  /** Whether somebody has to grade: then an email may tell about it (ADR 0056). */
  open: boolean;
  errors: QuizErrors['settings'];
  onChange: (next: Partial<SettingsDraft>) => void;
}) {
  const t = useTranslations('web.quizEditor');
  const errorText = useQuizErrorText();
  const ids = useId();
  const fields: { name: SettingField; hint: string; unit?: string }[] = [
    { name: 'pass', hint: t('passHint'), unit: '%' },
    { name: 'minutes', hint: t('minutesHint'), unit: t('minutesUnit') },
    { name: 'attempts', hint: t('attemptsHint') },
    { name: 'draw', hint: t('drawHint', { count }) },
  ];
  return (
    <Card aria-labelledby={`${ids}-title`} className="lg:col-start-1">
      <CardHeader>
        <CardTitle id={`${ids}-title`}>{t('settings')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {fields.map(({ name, hint, unit }) => {
          const error = errorText(errors[name]);
          return (
            <FormField
              key={name}
              id={`${ids}-${name}`}
              label={name === 'draw' ? t(name) : <RequiredLabel>{t(name)}</RequiredLabel>}
              hint={error ? undefined : hint}
              error={error}
            >
              {(field) => (
                <span className="flex items-center gap-2">
                  <Input
                    {...field}
                    required={name !== 'draw'}
                    inputMode="numeric"
                    className="w-24"
                    value={settings[name]}
                    onChange={(event) => onChange({ [name]: event.target.value })}
                  />
                  {unit ? (
                    <span aria-hidden="true" className="text-sm text-text-secondary">
                      {unit}
                    </span>
                  ) : null}
                </span>
              )}
            </FormField>
          );
        })}
        <label className="flex items-start gap-3 text-sm font-medium">
          <Checkbox
            checked={settings.shuffle}
            onCheckedChange={(state) => onChange({ shuffle: state === true })}
          />
          {t('shuffle')}
        </label>
        {open ? (
          <label className="flex items-start gap-3 text-sm font-medium">
            <Checkbox
              checked={settings.notify}
              onCheckedChange={(state) => onChange({ notify: state === true })}
            />
            {t('notify')}
          </label>
        ) : null}
        <p className="text-sm text-text-secondary">{t('attemptsNote')}</p>
      </CardContent>
    </Card>
  );
}
