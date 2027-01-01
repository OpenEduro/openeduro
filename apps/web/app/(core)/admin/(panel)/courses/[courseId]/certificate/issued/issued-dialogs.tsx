'use client';

import {
  PERSON_NAME_MAX_LENGTH,
  REVOKE_NOTE_MAX_LENGTH,
  REVOKE_REASONS,
} from '@openeduro/certificates/rules';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormField,
  Input,
  Select,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  issueErrors,
  personNameError,
  revokeErrors,
  type CertificateFieldError,
  type CertificateFieldErrors,
  type CertificateNotice,
} from '../../../../../../../../lib/certificate-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { issueByHandAction, renameCertificateAction, revokeCertificateAction } from '../actions';
import type { IssuedRow } from './issued-certificates';

interface DialogState {
  courseId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}

/** What a dialog's save found: done, a refusal above the form, or errors its fields show. */
type Answer = 'done' | 'fields' | CertificateNotice;

/** The form of a dialog: validates, saves once at a time, closes on success and shows a refusal above the fields. */
function DialogForm({
  errors,
  submit,
  submitLabel,
  danger = false,
  onSubmitted,
  onClose,
  children,
}: {
  errors: CertificateFieldErrors;
  submit: () => Promise<Answer>;
  submitLabel: string;
  danger?: boolean;
  /** From the first try on, the fields show their errors. */
  onSubmitted: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations('web.certificates');
  const router = useRouter();
  const [notice, setNotice] = useState<CertificateNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    onSubmitted();
    setNotice(undefined);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const answer = await submit().catch(() => 'unexpected' as const);
    pendingRef.current = false;
    setPending(false);
    if (answer === 'fields') {
      focusFirstInvalid();
      return;
    }
    if (answer !== 'done') {
      setNotice(answer);
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <form
      ref={ref}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      {children}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          type="submit"
          variant={danger ? 'destructive' : 'primary'}
          aria-disabled={pending || undefined}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** The text of a field's error as the prop of `FormField`, none without an error. */
function useErrorProp() {
  const t = useTranslations('web.certificates.errors');
  return (error: CertificateFieldError | undefined) =>
    error ? { error: t(error.key, 'values' in error ? error.values : {}) } : {};
}

/**
 * "Wydaj ręcznie" (D2): to one student of the course by email. The name and the confirmation appear only when the
 * server asks for them: an account without a whole name, a course not completed.
 */
export function IssueDialog({ courseId, open, onOpenChange, onCloseAutoFocus }: DialogState) {
  const t = useTranslations('web.certificates.issue');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('title')}
      description={t('description')}
      closeLabel={t('close')}
    >
      <IssueForm courseId={courseId} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

const NOTHING_ASKED = { name: false, anyway: false };

function IssueForm({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const t = useTranslations('web.certificates.issue');
  const errorProp = useErrorProp();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState({ email: '', name: '', anyway: false });
  const [asked, setAsked] = useState(NOTHING_ASKED);
  // The field the server just asked for takes the focus once it is on the page.
  const [appeared, setAppeared] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (appeared) document.getElementById(appeared.id)?.focus();
  }, [appeared]);
  const [submitted, setSubmitted] = useState(false);
  const [stranger, setStranger] = useState(false);
  const found = issueErrors(values, asked);
  const errors: CertificateFieldErrors<'email' | 'name' | 'anyway'> = {
    ...(submitted ? found : {}),
    ...(stranger ? { email: { key: 'notStudent' } } : {}),
  };
  const anywayError = errorProp(errors.anyway).error;

  async function submit(): Promise<Answer> {
    const result = await issueByHandAction(courseId, values);
    if (result.ok) {
      snackbar.show(t('done', { number: result.value }));
      return 'done';
    }
    if ('notice' in result) return result.notice;
    if (result.asks === 'student') setStranger(true);
    else {
      setAsked((current) => ({ ...current, [result.asks]: true }));
      // What just appeared is not wrong yet.
      setSubmitted(false);
      setAppeared({ id: `${ids}-${result.asks}` });
    }
    return 'fields';
  }

  return (
    <DialogForm
      errors={found}
      submit={submit}
      submitLabel={t('submit')}
      onSubmitted={() => setSubmitted(true)}
      onClose={onClose}
    >
      <FormField
        id={`${ids}-email`}
        label={<RequiredLabel>{t('email')}</RequiredLabel>}
        {...(errors.email ? {} : { hint: t('emailHint') })}
        {...errorProp(errors.email)}
      >
        {(field) => (
          <Input
            {...field}
            type="email"
            autoComplete="off"
            required
            value={values.email}
            onChange={(event) => {
              // What the server asked for was about another person.
              setValues({ email: event.target.value, name: '', anyway: false });
              setAsked(NOTHING_ASKED);
              setStranger(false);
            }}
          />
        )}
      </FormField>
      {asked.name ? (
        <FormField
          id={`${ids}-name`}
          label={<RequiredLabel>{t('name')}</RequiredLabel>}
          hint={t('nameHint')}
          {...errorProp(errors.name)}
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              required
              maxLength={PERSON_NAME_MAX_LENGTH}
              value={values.name}
              onChange={(event) => setValues({ ...values, name: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
      {asked.anyway ? (
        <ConfirmBox
          id={`${ids}-anyway`}
          label={t('anyway')}
          checked={values.anyway}
          onChange={(anyway) => setValues({ ...values, anyway })}
          error={anywayError}
        />
      ) : null}
    </DialogForm>
  );
}

/** A checkbox that has to be ticked, with its error under it. */
function ConfirmBox({
  id,
  label,
  checked,
  onChange,
  error,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={checked}
          onCheckedChange={(state) => onChange(state === true)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** "Popraw imię i nazwisko" (D3): the number, the date and the link stay. */
export function RenameDialog({
  courseId,
  row,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: DialogState & { row: IssuedRow }) {
  const t = useTranslations('web.certificates.rename');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('title')}
      description={t('description', { number: row.number })}
      closeLabel={t('close')}
    >
      <RenameForm courseId={courseId} row={row} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function RenameForm({
  courseId,
  row,
  onClose,
}: {
  courseId: string;
  row: IssuedRow;
  onClose: () => void;
}) {
  const t = useTranslations('web.certificates.rename');
  const errorProp = useErrorProp();
  const snackbar = useSnackbar();
  const id = useId();
  const [name, setName] = useState(row.name);
  const [submitted, setSubmitted] = useState(false);
  const error = personNameError(name);
  return (
    <DialogForm
      errors={error ? { name: error } : {}}
      submit={async () => {
        const result = await renameCertificateAction(courseId, row.id, name);
        if (!result.ok) return result.notice;
        snackbar.show(t('done'));
        return 'done';
      }}
      submitLabel={t('submit')}
      onSubmitted={() => setSubmitted(true)}
      onClose={onClose}
    >
      <FormField
        id={id}
        label={<RequiredLabel>{t('name')}</RequiredLabel>}
        {...errorProp(submitted ? error : undefined)}
      >
        {(field) => (
          <Input
            {...field}
            autoComplete="off"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </FormField>
    </DialogForm>
  );
}

/** "Odwołać certyfikat?" (D8): a reason the student is told, and that it cannot be undone. */
export function RevokeDialog({
  courseId,
  row,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: DialogState & { row: IssuedRow }) {
  const t = useTranslations('web.certificates.revoke');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('title')}
      description={t('description', { number: row.number, name: row.name })}
      closeLabel={t('close')}
    >
      <RevokeForm courseId={courseId} row={row} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

function RevokeForm({
  courseId,
  row,
  onClose,
}: {
  courseId: string;
  row: IssuedRow;
  onClose: () => void;
}) {
  const t = useTranslations('web.certificates.revoke');
  const errorProp = useErrorProp();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState({ reason: '', note: '', understood: false });
  const [submitted, setSubmitted] = useState(false);
  const found = revokeErrors(values);
  const errors = submitted ? found : {};
  return (
    <DialogForm
      errors={found}
      submit={async () => {
        const result = await revokeCertificateAction(courseId, row.id, values);
        if (!result.ok) return result.notice;
        snackbar.show(t('done'));
        return 'done';
      }}
      submitLabel={t('submit')}
      danger
      onSubmitted={() => setSubmitted(true)}
      onClose={onClose}
    >
      <FormField
        id={`${ids}-reason`}
        label={<RequiredLabel>{t('reason')}</RequiredLabel>}
        {...errorProp(errors.reason)}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={values.reason}
            onChange={(event) => setValues({ ...values, reason: event.target.value })}
          >
            <option value="">{t('choose')}</option>
            {REVOKE_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {t(`reasons.${reason}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {values.reason === 'other' ? (
        <FormField
          id={`${ids}-note`}
          label={<RequiredLabel>{t('note')}</RequiredLabel>}
          aside={`${values.note.trim().length}/${REVOKE_NOTE_MAX_LENGTH}`}
          hint={t('noteHint')}
          {...errorProp(errors.note)}
        >
          {(field) => (
            <Textarea
              {...field}
              required
              rows={2}
              value={values.note}
              onChange={(event) => setValues({ ...values, note: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
      <ConfirmBox
        id={`${ids}-understood`}
        label={t('understood')}
        checked={values.understood}
        onChange={(understood) => setValues({ ...values, understood })}
        error={errorProp(errors.understood).error}
      />
      <p className="text-sm text-text-secondary">{t('email')}</p>
    </DialogForm>
  );
}
