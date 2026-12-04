'use client';

import { LESSON_KINDS, LESSON_TITLE_MAX_LENGTH } from '@openeduro/courses/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  RadioCards,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  newLessonErrors,
  type CourseNotice,
  type FieldErrors,
  type NewLessonValues,
} from '../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { createLessonAction } from '../actions';
import { useCourseErrorText, withoutField } from '../form-errors';

/** "+ Dodaj lekcję": a small dialog for the title and the kind; the new lesson then opens in its editor. */
export function LessonDialog({
  courseId,
  moduleId,
  trigger,
}: {
  courseId: string;
  moduleId: string;
  trigger: ReactNode;
}) {
  const t = useTranslations('web.courses');
  const [open, setOpen] = useState(false);
  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t('newLesson.title')}
      closeLabel={t('close')}
    >
      <LessonForm courseId={courseId} moduleId={moduleId} onCancel={() => setOpen(false)} />
    </Dialog>
  );
}

function LessonForm({
  courseId,
  moduleId,
  onCancel,
}: {
  courseId: string;
  moduleId: string;
  onCancel: () => void;
}) {
  const t = useTranslations('web.courses.newLesson');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<NewLessonValues>({ title: '', kind: 'video' });
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: FieldErrors = { ...(submitted ? newLessonErrors(values) : {}), ...serverErrors };
  const titleError = errorText(errors.title);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(newLessonErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await createLessonAction(moduleId, values).catch(() => null);
    if (result?.ok) {
      // Stays pending: the editor opens next.
      snackbar.show(t('created'));
      router.push(`/admin/courses/${courseId}/lessons/${result.value}`);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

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
        aside={tCourses('counter', { count: values.title.length, max: LESSON_TITLE_MAX_LENGTH })}
        error={titleError}
      >
        {(field) => (
          <Input
            {...field}
            required
            value={values.title}
            onChange={(event) => {
              setValues((current) => ({ ...current, title: event.target.value }));
              setServerErrors((current) => withoutField(current, 'title'));
            }}
          />
        )}
      </FormField>
      <fieldset>
        <legend id={`${ids}-kind`} className="mb-2 text-sm font-medium text-text-primary">
          <RequiredLabel>{t('kind')}</RequiredLabel>
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-kind`}
          value={values.kind}
          onValueChange={(kind) => setValues((current) => ({ ...current, kind }))}
          options={LESSON_KINDS.map((kind) => ({
            value: kind,
            title: tCourses(`program.kinds.${kind}`),
          }))}
          className="sm:grid-cols-3"
        />
      </fieldset>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tCourses('cancel')}
        </Button>
        <Button type="submit">{t('submit')}</Button>
      </div>
    </form>
  );
}
