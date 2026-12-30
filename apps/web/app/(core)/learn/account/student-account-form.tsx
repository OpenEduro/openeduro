'use client';

import { NAME_MAX_LENGTH, PANEL_LOCALES } from '@openeduro/auth/rules';
import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  SaveBar,
  Button,
  Select,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  accountFailure,
  profileErrors,
  studentPasswordErrors,
  type AccountFieldError,
  type AccountNotice,
} from '../../../../lib/account-forms';
import { postAuth } from '../../../../lib/auth-client';
import type { AuthFailure } from '../../../../lib/auth-forms';
import { RequiredLabel } from '../../(auth)/form-kit';
import { setPasswordAction } from './actions';

const PATH = '/learn/account';
const FIELDS = ['name', 'email', 'current', 'next', 'repeat'] as const;
type Field = (typeof FIELDS)[number];
type FieldErrors = Partial<Record<Field, AccountFieldError>>;
type Done = 'saved' | 'emailPending' | 'emailChanged' | 'passwordChanged' | 'passwordSet';

export interface StudentProfile {
  name: string;
  email: string;
  locale: (typeof PANEL_LOCALES)[number];
}

const NO_PASSWORD = { current: '', next: '', repeat: '' };
const isField = (field: string): field is Field => FIELDS.some((known) => known === field);

/**
 * Profile, language and password of mockup StudentAccount, saved together (as the panel's Account): each part goes to
 * its own endpoint, and a part that fails stops the rest and keeps what was saved.
 */
export function StudentAccountForm({
  initial,
  hasPassword,
  emailLink,
}: {
  initial: StudentProfile;
  /** Without one the student signs in with links, and sets a first password here. */
  hasPassword: boolean;
  /** How the link sent to a new address ended, when the page was opened with it. */
  emailLink: 'changed' | 'failed' | null;
}) {
  const t = useTranslations('web.account');
  const tOwn = useTranslations('web.learn.settings');
  const tError = useTranslations('web.account.errors');
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial);
  const [values, setValues] = useState({ ...initial, ...NO_PASSWORD });
  const [withPassword, setWithPassword] = useState(hasPassword);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<AccountNotice>();
  const [done, setDone] = useState<readonly Done[]>(
    emailLink === 'changed' ? ['emailChanged'] : [],
  );
  const [linkFailed, setLinkFailed] = useState(emailLink === 'failed');
  const [pendingEmail, setPendingEmail] = useState('');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  // The result of the emailed link (`?email=changed`) is shown once, not on a reload.
  useEffect(() => {
    if (window.location.search) router.replace(PATH, { scroll: false });
  }, [router]);

  const validate = (): FieldErrors => ({
    ...profileErrors(values),
    ...studentPasswordErrors(values, withPassword),
  });
  const errors: FieldErrors = { ...(submitted ? validate() : {}), ...serverErrors };
  const errorText = (field: Field) => {
    const error = errors[field];
    return error ? tError(error.key, error.values) : undefined;
  };

  function change(field: Field, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    // Removed, not set to undefined: the spread above would let it hide the field's own validation error.
    setServerErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([name]) => name !== field)),
    );
  }

  function cancel() {
    setValues({ ...baseline, ...NO_PASSWORD });
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setLinkFailed(false);
    setDone([]);
  }

  function showFailure(failure: AuthFailure) {
    const answer = accountFailure(failure);
    if ('notice' in answer || !isField(answer.field)) {
      setNotice('notice' in answer ? answer.notice : 'unexpected');
      return;
    }
    setServerErrors({ [answer.field]: answer.error });
    focusFirstInvalid();
  }

  /** Sends the changed parts in order and stops at the first failure; returns what got saved until then. */
  async function send(): Promise<{ saved: StudentProfile; done: Done[] }> {
    const name = values.name.trim();
    const email = values.email.trim();
    let saved = baseline;
    let completed: Done[] = [];
    const stop = (failure: AuthFailure) => {
      showFailure(failure);
      return { saved, done: completed };
    };
    if (name !== baseline.name || values.locale !== baseline.locale) {
      const result = await postAuth('/update-user', {
        ...(name !== baseline.name ? { name } : {}),
        ...(values.locale !== baseline.locale ? { locale: values.locale } : {}),
      });
      if (!result.ok) return stop(result);
      saved = { ...saved, name, locale: values.locale };
      completed = ['saved'];
    }
    if (email.toLowerCase() !== baseline.email.toLowerCase()) {
      const result = await postAuth('/change-email', {
        newEmail: email,
        callbackURL: `${PATH}?email=changed`,
      });
      if (!result.ok) return stop(result);
      // The address changes only once the link is opened; until then the field shows the current one.
      setPendingEmail(email);
      setValues((current) => ({ ...current, email: baseline.email }));
      completed = [...completed, 'emailPending'];
    }
    if (values.next !== '') {
      if (withPassword) {
        const result = await postAuth('/change-password', {
          currentPassword: values.current,
          newPassword: values.next,
          revokeOtherSessions: true,
        });
        if (!result.ok) return stop(result);
      } else if (!(await setPasswordAction(values.next))) return stop({ status: 0 });
      completed = [...completed, withPassword ? 'passwordChanged' : 'passwordSet'];
      setWithPassword(true);
      setValues((current) => ({ ...current, ...NO_PASSWORD }));
    }
    return { saved, done: completed };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    if (Object.keys(validate()).length > 0) {
      setSubmitted(true);
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setSubmitted(false);
    setNotice(undefined);
    setLinkFailed(false);
    setDone([]);
    setDone([]);
    try {
      const result = await send();
      setBaseline(result.saved);
      setDone(result.done);
      // The name in the header and the language are rendered on the server.
      if (result.saved !== baseline) router.refresh();
    } catch {
      setNotice('unexpected');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const doneText = (item: Done) => {
    if (item === 'emailPending') return t(item, { email: pendingEmail });
    return item === 'passwordSet' ? tOwn('passwordSet') : t(item);
  };
  const passwordField = (
    field: 'current' | 'next' | 'repeat',
    label: string,
    autoComplete: string,
    hint?: string,
  ) => (
    <FormField id={field} label={label} hint={hint} error={errorText(field)}>
      {(props) => (
        <Input
          {...props}
          type="password"
          autoComplete={autoComplete}
          value={values[field]}
          onChange={(event) => change(field, event.target.value)}
        />
      )}
    </FormField>
  );

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {linkFailed ? <Alert tone="error">{tOwn('emailLinkFailed')}</Alert> : null}
      {notice ? <Alert tone="error">{tError(notice)}</Alert> : null}
      {done.map((item) => (
        <Alert key={item} tone="success">
          {doneText(item)}
        </Alert>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>{t('profile')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id="name"
            label={<RequiredLabel>{t('name')}</RequiredLabel>}
            aside={t('counter', { count: values.name.trim().length, max: NAME_MAX_LENGTH })}
            error={errorText('name')}
          >
            {(field) => (
              <Input
                {...field}
                required
                autoComplete="name"
                value={values.name}
                onChange={(event) => change('name', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="email"
            label={<RequiredLabel>{t('email')}</RequiredLabel>}
            hint={t('emailHint')}
            error={errorText('email')}
          >
            {(field) => (
              <Input
                {...field}
                type="email"
                required
                autoComplete="email"
                value={values.email}
                onChange={(event) => change('email', event.target.value)}
              />
            )}
          </FormField>
          <FormField id="locale" label={tOwn('language')}>
            {(field) => (
              <Select
                {...field}
                value={values.locale}
                onChange={(event) => {
                  const locale = PANEL_LOCALES.find((each) => each === event.target.value);
                  if (locale) setValues((current) => ({ ...current, locale }));
                }}
              >
                {PANEL_LOCALES.map((locale) => (
                  <option key={locale} value={locale}>
                    {t(`languages.${locale}`)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{tOwn('password')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {withPassword ? (
            passwordField(
              'current',
              t('currentPassword'),
              'current-password',
              t('currentPasswordHint'),
            )
          ) : (
            <p className="text-text-secondary">{tOwn('noPassword')}</p>
          )}
          {passwordField('next', t('newPassword'), 'new-password', tOwn('passwordHint'))}
          {passwordField('repeat', t('repeatPassword'), 'new-password')}
        </CardContent>
      </Card>
      <SaveBar
        // Above the menu at the bottom of narrow screens (StudentShell).
        className="bottom-14 sm:bottom-0"
        saveLabel={t('save')}
        extra={
          <Button variant="ghost" onClick={cancel}>
            {t('cancel')}
          </Button>
        }
      />
    </form>
  );
}
