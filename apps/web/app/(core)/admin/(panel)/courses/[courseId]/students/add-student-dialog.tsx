'use client';

import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormField,
  Input,
  Select,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  addStudentErrors,
  STUDENT_ACCESSES,
  type AddStudentValues,
  type StudentFieldError,
  type StudentFieldErrors,
  type StudentNotice,
} from '../../../../../../../lib/student-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { addStudentAction } from './actions';

const INITIAL: AddStudentValues = { email: '', access: 'lifetime', date: '', welcome: true };

/**
 * "Dodaj kursanta do kursu" (mockup CourseStudents): the email, the access (without an end or until a day) and the
 * welcome email. Validation applies to the open dialog only; on success it closes, a snackbar confirms and `onAdded`
 * runs before the dialog gives the focus back (`onCloseAutoFocus`).
 */
export function AddStudentDialog({
  courseId,
  today,
  open,
  onOpenChange,
  onAdded,
  onCloseAutoFocus,
}: {
  courseId: string;
  /** The platform's calendar day: the access must end after it. */
  today: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.students.dialog');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title')}
      closeLabel={t('close')}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <AddStudentForm
        courseId={courseId}
        today={today}
        onCancel={() => onOpenChange(false)}
        onAdded={() => {
          onAdded();
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

function AddStudentForm({
  courseId,
  today,
  onCancel,
  onAdded,
}: {
  courseId: string;
  today: string;
  onCancel: () => void;
  onAdded: () => void;
}) {
  const t = useTranslations('web.students');
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(INITIAL);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<StudentFieldErrors>({});
  const [notice, setNotice] = useState<StudentNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // Closed while the save ran (Escape, "Anuluj"): the answer must not close or confirm a dialog opened since.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const errors: StudentFieldErrors = {
    ...(submitted ? addStudentErrors(values, today) : {}),
    ...serverErrors,
  };
  const errorText = (error: StudentFieldError | undefined) =>
    error ? t(`errors.${error.key}`) : undefined;
  const emailError = errorText(errors.email);

  function change(next: Partial<AddStudentValues>) {
    setValues((current) => ({ ...current, ...next }));
    // A refusal of the server belongs to what was sent: a change clears it.
    const changed = new Set([
      ...('email' in next ? ['email'] : []),
      ...('date' in next || 'access' in next ? ['date'] : []),
    ]);
    setServerErrors(
      (current) =>
        Object.fromEntries(
          Object.entries(current).filter(([field]) => !changed.has(field)),
        ) as StudentFieldErrors,
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(addStudentErrors(values, today)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await addStudentAction(courseId, values).catch(() => null);
    if (!mountedRef.current) {
      // The list still shows what the server did.
      if (result?.ok) router.refresh();
      return;
    }
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t(values.welcome ? 'dialog.added' : 'dialog.addedQuietly'));
      onAdded();
      router.refresh();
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

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <FormField
        id={`${ids}-email`}
        label={<RequiredLabel>{t('dialog.email')}</RequiredLabel>}
        hint={emailError ? undefined : t('dialog.emailHint')}
        error={emailError}
      >
        {(field) => (
          <Input
            {...field}
            type="email"
            autoComplete="off"
            required
            value={values.email}
            onChange={(event) => change({ email: event.target.value })}
          />
        )}
      </FormField>
      <FormField id={`${ids}-access`} label={<RequiredLabel>{t('dialog.access')}</RequiredLabel>}>
        {(field) => (
          <Select
            {...field}
            required
            value={values.access}
            onChange={(event) => {
              const access = STUDENT_ACCESSES.find((each) => each === event.target.value);
              if (access) change({ access });
            }}
          >
            {STUDENT_ACCESSES.map((access) => (
              <option key={access} value={access}>
                {t(`dialog.accesses.${access}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {values.access === 'until' ? (
        <FormField
          id={`${ids}-date`}
          label={<RequiredLabel>{t('dialog.date')}</RequiredLabel>}
          error={errorText(errors.date)}
        >
          {(field) => (
            <Input
              {...field}
              type="date"
              required
              value={values.date}
              onChange={(event) => change({ date: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${ids}-welcome`}
          checked={values.welcome}
          onCheckedChange={(state) => change({ welcome: state === true })}
        />
        <label htmlFor={`${ids}-welcome`} className="text-sm">
          {t('dialog.welcome')}
        </label>
      </div>
      <p className="text-sm text-text-secondary">{t('dialog.note')}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit">{t('dialog.submit')}</Button>
      </div>
    </form>
  );
}
