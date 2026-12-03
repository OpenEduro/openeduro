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
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  moduleDeletionErrors,
  moduleErrors,
  moduleValues,
  type CourseNotice,
  type FieldErrors,
  type ModuleDeletionValues,
  type ModuleValues,
} from '../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { deleteModuleAction, saveModuleAction, type CourseActionResult } from '../actions';
import { useCourseErrorText, withoutField } from '../form-errors';

const NEW_MODULE: ModuleValues = { title: '', description: '', release: 'immediately', days: '' };
const KEEP: ModuleDeletionValues = { choice: 'keep', targetModuleId: '', confirmName: '' };

/**
 * Mockup `ModuleEditor`: a dialog to add a module ("+ Moduł") or edit one, with its deletion folded away. Errors
 * stay inside the dialog; on success it closes and a snackbar confirms.
 */
export function ModuleDialog({
  courseId,
  module,
  modules,
  trigger,
  onDone,
}: {
  courseId: string;
  /** The module to edit; without it the dialog adds one. */
  module?: ModuleDetail;
  modules: readonly ModuleDetail[];
  trigger: ReactNode;
  /** After the dialog closed on success (the focus may need a new place when its trigger went). */
  onDone: () => void;
}) {
  const t = useTranslations('web.courses');
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t(module ? 'module.editTitle' : 'module.createTitle')}
      closeLabel={t('close')}
    >
      <ModuleForm
        courseId={courseId}
        module={module}
        modules={modules}
        onCancel={() => setOpen(false)}
        onSaved={() => {
          setOpen(false);
          onDone();
        }}
      />
    </Dialog>
  );
}

function ModuleForm({
  courseId,
  module,
  modules,
  onCancel,
  onSaved,
}: {
  courseId: string;
  module?: ModuleDetail;
  modules: readonly ModuleDetail[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('web.courses.module');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(module ? moduleValues(module) : NEW_MODULE);
  const [deletion, setDeletion] = useState(KEEP);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const lessonCount = module?.lessons.length ?? 0;
  const targets = modules.filter((other) => other.id !== module?.id);
  const deleting = deletion.choice !== 'keep';

  // Only what the submit does is checked: the module's fields, or the deletion's.
  const validate = (): FieldErrors =>
    module && deleting
      ? moduleDeletionErrors(deletion, module.title, lessonCount)
      : moduleErrors(values);
  const errors: FieldErrors = { ...(submitted ? validate() : {}), ...serverErrors };
  const text = (field: string) => errorText(errors[field]);

  function change(field: keyof ModuleValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutField(current, field));
  }

  function changeDeletion(field: keyof ModuleDeletionValues, value: string) {
    setDeletion((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutField(current, field));
  }

  async function send(): Promise<CourseActionResult<unknown> | null> {
    if (module && deleting) return deleteModuleAction(courseId, module.id, deletion);
    return saveModuleAction(courseId, module?.id ?? null, values);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(validate()).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await send().catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t(module ? (deleting ? 'deleted' : 'saved') : 'created'));
      onSaved();
      return;
    }
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  const titleError = text('title');
  const descriptionError = text('description');
  const daysError = text('days');
  const targetError = text('targetModuleId');
  const confirmError = text('confirmName');
  const choices =
    lessonCount > 0 ? (['keep', 'move', 'delete'] as const) : (['keep', 'delete'] as const);
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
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
        <details className="rounded-lg border border-border">
          <summary
            className={`cursor-pointer rounded-lg px-3 py-2 text-sm font-medium text-danger-foreground focus-visible:outline-2 focus-visible:outline-ring`}
          >
            {t('delete')}
          </summary>
          <div className="flex flex-col gap-4 border-t border-border p-3">
            <fieldset>
              <legend id={`${ids}-choice`} className="mb-2 text-sm font-medium text-text-primary">
                {lessonCount > 0 ? t('deleteLessons', { count: lessonCount }) : t('deleteEmpty')}
              </legend>
              <RadioCards
                aria-labelledby={`${ids}-choice`}
                value={deletion.choice}
                onValueChange={(choice) => changeDeletion('choice', choice)}
                options={choices.map((choice) => {
                  const key = choice === 'delete' && lessonCount === 0 ? 'deleteEmpty' : choice;
                  return {
                    value: choice,
                    title: t(`choices.${key}.title`),
                    description: t(`choices.${key}.description`),
                    // Lessons can only move to another module of the course.
                    disabled: choice === 'move' && targets.length === 0,
                  };
                })}
                className="sm:grid-cols-3"
              />
            </fieldset>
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
