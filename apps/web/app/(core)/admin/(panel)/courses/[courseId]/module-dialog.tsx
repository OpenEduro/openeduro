'use client';

import type { ModuleDetail } from '@openeduro/courses';
import {
  MODULE_DESCRIPTION_MAX_LENGTH,
  MODULE_RELEASES,
  MODULE_TITLE_MAX_LENGTH,
} from '@openeduro/courses/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  RadioCards,
  Select,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import {
  moduleDeletionErrors,
  moduleErrors,
  moduleValues,
  type CourseNotice,
  type FieldErrors,
  type ModuleDeletionValues,
  type ModuleValues,
} from '../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { deleteModuleAction, saveModuleAction, type CourseActionResult } from '../actions';
import { useCourseErrorText, withoutField } from '../form-errors';

const NEW_MODULE: ModuleValues = { title: '', description: '', release: 'immediately', days: '' };
const KEEP: ModuleDeletionValues = { choice: 'keep', targetModuleId: '', confirmName: '' };
/** A module without lessons is deleted as it is: nothing to move, nothing to confirm by name. */
const DELETE_EMPTY: ModuleDeletionValues = {
  choice: 'delete',
  targetModuleId: '',
  confirmName: '',
};

type Outcome = 'created' | 'saved' | 'deleted';

/**
 * Mockup `ModuleEditor`: a dialog to add a module ("+ Moduł") or edit one. "Zapisz moduł" only saves the module;
 * deleting it is a separate, folded-away section with its own button. Errors stay inside the dialog; on success it
 * closes and a snackbar confirms.
 */
export function ModuleDialog({
  courseId,
  module,
  modules,
  trigger,
  fallbackFocus,
  triggerStays = true,
}: {
  courseId: string;
  /** The module to edit; without it the dialog adds one. */
  module?: ModuleDetail;
  modules: readonly ModuleDetail[];
  trigger: ReactNode;
  /** Takes the focus when the dialog's trigger is gone: its module was deleted, or it was the empty program's. */
  fallbackFocus: RefObject<HTMLElement | null>;
  /** False for a trigger that disappears once a module is added (the empty program's button). */
  triggerStays?: boolean;
}) {
  const t = useTranslations('web.courses');
  const [open, setOpen] = useState(false);
  // Set before the request: a success can remove the trigger (and this dialog) before the answer is handled.
  const outcome = useRef<Outcome | null>(null);
  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t(module ? 'module.editTitle' : 'module.createTitle')}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        const triggerGone =
          outcome.current === 'deleted' || (outcome.current === 'created' && !triggerStays);
        outcome.current = null;
        if (!triggerGone) return;
        event.preventDefault();
        fallbackFocus.current?.focus();
      }}
    >
      <ModuleForm
        courseId={courseId}
        module={module}
        modules={modules}
        outcome={outcome}
        onCancel={() => setOpen(false)}
        onDone={() => setOpen(false)}
      />
    </Dialog>
  );
}

function ModuleForm({
  courseId,
  module,
  modules,
  outcome,
  onCancel,
  onDone,
}: {
  courseId: string;
  module?: ModuleDetail;
  modules: readonly ModuleDetail[];
  outcome: RefObject<Outcome | null>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('web.courses.module');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(module ? moduleValues(module) : NEW_MODULE);
  const [deletion, setDeletion] = useState(KEEP);
  const [submitted, setSubmitted] = useState(false);
  const [deleteTried, setDeleteTried] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const { ref: deletionRef, focusFirstInvalid: focusFirstInvalidDeletion } =
    useFocusFirstInvalid<HTMLDivElement>();
  const lessonCount = module?.lessons.length ?? 0;
  const targets = modules.filter((other) => other.id !== module?.id);
  const chosen = lessonCount > 0 ? deletion : DELETE_EMPTY;
  const deletionErrors = (): FieldErrors =>
    module ? moduleDeletionErrors(chosen, module.title, lessonCount) : {};
  const errors: FieldErrors = {
    ...(submitted ? moduleErrors(values) : {}),
    ...(deleteTried ? deletionErrors() : {}),
    ...serverErrors,
  };
  const text = (field: string) => errorText(errors[field]);

  function change(field: keyof ModuleValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutField(current, field));
  }

  function changeDeletion(field: keyof ModuleDeletionValues, value: string) {
    setDeletion((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutField(current, field));
  }

  // Folding the section away takes the deletion back: nothing is deleted without its own button.
  function toggleDeletion(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open) return;
    setDeletion(KEEP);
    setDeleteTried(false);
    setServerErrors((current) =>
      withoutField<string>(withoutField<string>(current, 'targetModuleId'), 'confirmName'),
    );
  }

  /** Sends one request; on success the dialog closes with a snackbar, otherwise the answer is shown. */
  async function run(
    done: Outcome,
    send: () => Promise<CourseActionResult<unknown>>,
    focusInvalid: () => void,
  ) {
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    outcome.current = done;
    const result = await send().catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t(done));
      onDone();
      return;
    }
    outcome.current = null;
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusInvalid();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (Object.keys(moduleErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    await run(
      module ? 'saved' : 'created',
      () => saveModuleAction(courseId, module?.id ?? null, values),
      focusFirstInvalid,
    );
  }

  async function remove() {
    if (!module || pendingRef.current) return;
    setDeleteTried(true);
    if (Object.keys(deletionErrors()).length > 0) {
      focusFirstInvalidDeletion();
      return;
    }
    await run(
      'deleted',
      () => deleteModuleAction(courseId, module.id, chosen),
      focusFirstInvalidDeletion,
    );
  }

  const titleError = text('title');
  const descriptionError = text('description');
  const daysError = text('days');
  const targetError = text('targetModuleId');
  const confirmError = text('confirmName');
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{tCourses(`errors.${notice}`)}</Alert> : null}
      <FormField
        id={`${ids}-title`}
        label={<RequiredLabel>{t('name')}</RequiredLabel>}
        aside={tCourses('counter', { count: values.title.length, max: MODULE_TITLE_MAX_LENGTH })}
        error={titleError}
      >
        {(field) => (
          <Input
            {...field}
            required
            value={values.title}
            onChange={(event) => change('title', event.target.value)}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-description`}
        label={t('description')}
        aside={tCourses('counter', {
          count: values.description.length,
          max: MODULE_DESCRIPTION_MAX_LENGTH,
        })}
        error={descriptionError}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={2}
            value={values.description}
            onChange={(event) => change('description', event.target.value)}
          />
        )}
      </FormField>
      <FormField id={`${ids}-release`} label={<RequiredLabel>{t('release')}</RequiredLabel>}>
        {(field) => (
          <Select
            {...field}
            value={values.release}
            onChange={(event) => change('release', event.target.value)}
          >
            {MODULE_RELEASES.map((release) => (
              <option key={release} value={release}>
                {t(`releases.${release}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {values.release === 'days' ? (
        <FormField
          id={`${ids}-days`}
          label={<RequiredLabel>{t('days')}</RequiredLabel>}
          hint={daysError ? undefined : t('daysHint')}
          error={daysError}
        >
          {(field) => (
            <span className="flex items-center gap-2">
              <Input
                {...field}
                required
                inputMode="numeric"
                className="w-24"
                value={values.days}
                onChange={(event) => change('days', event.target.value)}
              />
              <span aria-hidden="true" className="text-sm text-text-secondary">
                {t('daysUnit')}
              </span>
            </span>
          )}
        </FormField>
      ) : null}
      {module ? (
        <details className="rounded-lg border border-border" onToggle={toggleDeletion}>
          <summary className="cursor-pointer rounded-lg px-3 py-2 text-sm font-medium text-danger-foreground focus-visible:outline-2 focus-visible:outline-ring">
            {t('delete')}
          </summary>
          {/* Enter in the deletion's fields means its own button, never "Zapisz moduł". */}
          <div
            ref={deletionRef}
            className="flex flex-col gap-4 border-t border-border p-3"
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
              event.preventDefault();
              void remove();
            }}
          >
            {lessonCount > 0 ? (
              <fieldset>
                <legend id={`${ids}-choice`} className="mb-2 text-sm font-medium text-text-primary">
                  {t('deleteLessons', { count: lessonCount })}
                </legend>
                <RadioCards
                  aria-labelledby={`${ids}-choice`}
                  value={deletion.choice}
                  onValueChange={(choice) => changeDeletion('choice', choice)}
                  options={(['keep', 'move', 'delete'] as const).map((choice) => ({
                    value: choice,
                    title: t(`choices.${choice}.title`),
                    description: t(`choices.${choice}.description`),
                    // Lessons can only move to another module of the course.
                    disabled: choice === 'move' && targets.length === 0,
                  }))}
                  className="sm:grid-cols-3"
                />
              </fieldset>
            ) : (
              <p className="text-sm text-text-secondary">{t('deleteEmpty')}</p>
            )}
            {deletion.choice === 'move' ? (
              <FormField
                id={`${ids}-target`}
                label={<RequiredLabel>{t('target')}</RequiredLabel>}
                error={targetError}
              >
                {(field) => (
                  <Select
                    {...field}
                    value={deletion.targetModuleId}
                    onChange={(event) => changeDeletion('targetModuleId', event.target.value)}
                  >
                    <option value="">{t('targetPlaceholder')}</option>
                    {targets.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.title}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            ) : null}
            {deletion.choice === 'delete' && lessonCount > 0 ? (
              <FormField
                id={`${ids}-confirm`}
                label={<RequiredLabel>{t('confirmName')}</RequiredLabel>}
                hint={confirmError ? undefined : t('confirmHint')}
                error={confirmError}
              >
                {(field) => (
                  <Input
                    {...field}
                    required
                    autoComplete="off"
                    value={deletion.confirmName}
                    onChange={(event) => changeDeletion('confirmName', event.target.value)}
                  />
                )}
              </FormField>
            ) : null}
            {lessonCount === 0 || deletion.choice !== 'keep' ? (
              <div className="flex justify-end">
                <Button variant="destructive" onClick={remove}>
                  {t('delete')}
                </Button>
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tCourses('cancel')}
        </Button>
        <Button type="submit">{t(module ? 'save' : 'create')}</Button>
      </div>
    </form>
  );
}
