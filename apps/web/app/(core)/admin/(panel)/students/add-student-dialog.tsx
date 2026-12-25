'use client';

import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  addPersonErrors,
  type AccessOption,
  type AddPersonField,
  type AddPersonValues,
  type PersonErrors,
  type PersonNotice,
} from '../../../../../lib/people';
import { RequiredLabel } from '../../../(auth)/form-kit';
import { addStudentAction } from './actions';
import { LabelledCheckbox } from './labelled-checkbox';
import { TargetSelect } from './target-select';

const INITIAL: AddPersonValues = {
  name: '',
  email: '',
  target: '',
  tags: '',
  notify: true,
  consent: false,
};

/** "Dodaj kursanta" (mockup Students): a contact, or a person with access to one course or product. */
export function AddStudentDialog({
  open,
  onOpenChange,
  options,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: readonly AccessOption[];
  /** Returns the focus to what opened the dialog. */
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.people.dialog');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('title')}
      closeLabel={t('close')}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <AddStudentForm options={options} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function AddStudentForm({
  options,
  onClose,
}: {
  options: readonly AccessOption[];
  onClose: () => void;
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(INITIAL);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<PersonErrors<AddPersonField>>({});
  const [notice, setNotice] = useState<PersonNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // Closed while the save ran: the answer must not close or confirm a dialog opened since.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const errors = { ...(submitted ? addPersonErrors(values) : {}), ...serverErrors };
  const errorOf = (field: AddPersonField) => {
    const key = errors[field];
    return key ? { error: t(`errors.${key}`) } : {};
  };

  function change(next: Partial<AddPersonValues>) {
    setValues((current) => ({ ...current, ...next }));
    // A refusal of the server belongs to what was sent: a change of the field clears it.
    setServerErrors(
      (current) =>
        Object.fromEntries(
          Object.entries(current).filter(([field]) => !(field in next)),
        ) as PersonErrors<AddPersonField>,
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(addPersonErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await addStudentAction(values).catch(() => null);
    // Also after a refusal: a full course leaves the person on the list, without the access.
    router.refresh();
    if (!mountedRef.current) return;
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('dialog.added'));
      onClose();
      return;
    }
    const failure = result?.failure ?? { notice: 'unexpected' as const };
    if ('field' in failure) {
      setServerErrors({ [failure.field]: failure.error });
      focusFirstInvalid();
      return;
    }
    setNotice(failure.notice);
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
        id={`${ids}-name`}
        label={<RequiredLabel>{t('dialog.name')}</RequiredLabel>}
        {...errorOf('name')}
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            required
            value={values.name}
            onChange={(event) => change({ name: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-email`}
        label={<RequiredLabel>{t('dialog.email')}</RequiredLabel>}
        {...errorOf('email')}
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
      <FormField id={`${ids}-target`} label={t('dialog.access')} {...errorOf('target')}>
        {(field) => (
          <TargetSelect
            field={field}
            options={options}
            empty={t('dialog.noAccess')}
            value={values.target}
            onChange={(target) => change({ target })}
          />
        )}
      </FormField>
      <FormField
        id={`${ids}-tags`}
        label={t('dialog.tags')}
        hint={errors.tags ? undefined : t('dialog.tagsHint')}
        {...errorOf('tags')}
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            value={values.tags}
            onChange={(event) => change({ tags: event.target.value })}
          />
        )}
      </FormField>
      {values.target ? (
        <LabelledCheckbox
          label={t('dialog.notify')}
          checked={values.notify}
          onChange={(notify) => change({ notify })}
        />
      ) : null}
      <LabelledCheckbox
        label={<RequiredLabel>{t('dialog.consent')}</RequiredLabel>}
        error={errorOf('consent').error}
        checked={values.consent}
        onChange={(consent) => change({ consent })}
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit">{t('dialog.submit')}</Button>
      </div>
    </form>
  );
}
