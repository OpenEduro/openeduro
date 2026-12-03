'use client';

import { NAME_MAX_LENGTH, PANEL_LOCALES } from '@openeduro/auth/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  CardHeader,
  CardTitle,
  ErrorSummary,
  FormField,
  Input,
  SaveBar,
  Select,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  accountFailure,
  passwordChangeErrors,
  profileErrors,
  type AccountFieldError,
  type AccountNotice,
} from '../../../../lib/account-forms';
import { postAuth } from '../../../../lib/auth-client';
import type { AuthFailure } from '../../../../lib/auth-forms';
import { THEMES, type Theme } from '../../../../lib/theme';
import { PasswordStrength, RequiredLabel } from '../../../(auth)/form-kit';
import { savePreferences } from './actions';

const ACCOUNT_PATH = '/admin/account';
/** Where the confirmation link sent to the new address leads (Better Auth `/change-email`). */
const EMAIL_CHANGED_CALLBACK = `${ACCOUNT_PATH}?email=changed`;

const FIELDS = ['name', 'email', 'locale', 'theme', 'current', 'next', 'repeat'] as const;
type Field = (typeof FIELDS)[number];
type FieldErrors = Partial<Record<Field, AccountFieldError>>;
type Locale = (typeof PANEL_LOCALES)[number];
type Done = 'saved' | 'emailPending' | 'emailChanged' | 'passwordChanged';

export interface AccountProfile {
  name: string;
  email: string;
  locale: Locale;
  theme: Theme;
  /** The "/" shortcut to the search (WCAG 2.1.4: it can be turned off). */
  shortcuts: boolean;
}

type Values = AccountProfile & { current: string; next: string; repeat: string };

const NO_PASSWORD = { current: '', next: '', repeat: '' };

function isField(field: string): field is Field {
  return FIELDS.some((known) => known === field);
}

function withoutField(errors: FieldErrors, field: Field): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
}

/**
 * Profile, panel language, theme and password from mockup `Account` (PLAN 1.7), saved together from the sticky bar.
 * Each part goes to its own Better Auth endpoint over HTTP (ADR 0013); a part that fails stops the rest and keeps
 * what was already saved.
 */
export function AccountForm({
  initial,
  emailChanged,
}: {
  initial: AccountProfile;
  emailChanged: boolean;
}) {
  const t = useTranslations('web.account');
  const tError = useTranslations('web.account.errors');
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial);
  const [values, setValues] = useState<Values>({ ...initial, ...NO_PASSWORD });
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<AccountNotice>();
  const [done, setDone] = useState<readonly Done[]>(emailChanged ? ['emailChanged'] : []);
  const [pendingEmail, setPendingEmail] = useState('');
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const [focusField, setFocusField] = useState<{ field: Field; at: number }>();
  useEffect(() => {
    if (focusField) document.getElementById(focusField.field)?.focus();
  }, [focusField]);
  // The results of links back to this page (`?email=changed`, `?google=failed`) are shown once, not on a reload.
  useEffect(() => {
    if (window.location.search) router.replace(ACCOUNT_PATH, { scroll: false });
  }, [router]);

  const validate = (): FieldErrors => ({
    ...profileErrors(values),
    ...passwordChangeErrors(values),
  });
  const errors: FieldErrors = { ...(submitted ? validate() : {}), ...serverErrors };
  const errorText = (field: Field) => {
    const error = errors[field];
    return error ? tError(error.key, error.values) : undefined;
  };
  const errorList = FIELDS.flatMap((field) => {
    const message = errorText(field);
    return message ? [{ fieldId: field, message }] : [];
  });

  function toggleShortcuts(shortcuts: boolean) {
    setValues((current) => ({ ...current, shortcuts }));
  }

  function change(field: Field, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    // Removed, not set to undefined: the spread above would let it hide the field's own validation error.
    setServerErrors((current) => withoutField(current, field));
  }

  function cancel() {
    setValues({ ...baseline, ...NO_PASSWORD });
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setDone([]);
  }

  function showFailure(failure: AuthFailure) {
    const answer = accountFailure(failure);
    if ('notice' in answer || !isField(answer.field)) {
      setNotice('notice' in answer ? answer.notice : 'unexpected');
      return;
    }
    setServerErrors({ [answer.field]: answer.error });
    setFocusField({ field: answer.field, at: Date.now() });
  }

  /** Sends the changed parts in order and stops at the first failure; returns what got saved until then. */
  async function send(): Promise<{ saved: AccountProfile; done: Done[] }> {
    const name = values.name.trim();
    const email = values.email.trim();
    let saved = baseline;
    let completed: Done[] = [];
    const stop = (failure: AuthFailure) => {
      showFailure(failure);
      return { saved, done: completed };
    };
    if (name !== baseline.name || values.locale !== baseline.locale) {
      // Only what changed: the language must not be stored just because the name was edited.
      const result = await postAuth('/update-user', {
        ...(name !== baseline.name ? { name } : {}),
        ...(values.locale !== baseline.locale ? { locale: values.locale } : {}),
      });
      if (!result.ok) return stop(result);
      saved = { ...saved, name, locale: values.locale };
    }
    if (values.theme !== baseline.theme || values.shortcuts !== baseline.shortcuts) {
      try {
        await savePreferences({ theme: values.theme, shortcuts: values.shortcuts });
      } catch {
        return stop({ status: 0 });
      }
      saved = { ...saved, theme: values.theme, shortcuts: values.shortcuts };
    }
    if (saved !== baseline) completed = ['saved'];
    if (email.toLowerCase() !== baseline.email.toLowerCase()) {
      const result = await postAuth('/change-email', {
        newEmail: email,
        callbackURL: EMAIL_CHANGED_CALLBACK,
      });
      if (!result.ok) return stop(result);
      // The address changes only once the link is opened; until then the field shows the current one.
      setPendingEmail(email);
      setValues((current) => ({ ...current, email: baseline.email }));
      completed = [...completed, 'emailPending'];
    }
    if (values.next !== '') {
      const result = await postAuth('/change-password', {
        currentPassword: values.current,
        newPassword: values.next,
        revokeOtherSessions: true,
      });
      if (!result.ok) return stop(result);
      setValues((current) => ({ ...current, ...NO_PASSWORD }));
      completed = [...completed, 'passwordChanged'];
    }
    return { saved, done: completed };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    if (Object.keys(validate()).length > 0) {
      setSubmitted(true);
      setSummaryFocus((count) => count + 1);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    setServerErrors({});
    setDone([]);
    try {
      const result = await send();
      setBaseline(result.saved);
      setDone(result.done);
      // The shell's name, the panel language and the theme are rendered on the server.
      if (result.saved !== baseline) router.refresh();
    } catch {
      setNotice('unexpected');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {submitted && errorList.length > 0 ? (
        <ErrorSummary
          title={t('summary', { count: errorList.length })}
          errors={errorList}
          focusKey={summaryFocus}
        />
      ) : null}
      {notice ? <Alert tone="error">{tError(notice)}</Alert> : null}
      {done.map((item) => (
        <Alert key={item} tone="success">
          {item === 'emailPending' ? t(item, { email: pendingEmail }) : t(item)}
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
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="locale" label={t('language')}>
              {(field) => (
                <Select
                  {...field}
                  value={values.locale}
                  onChange={(event) => change('locale', event.target.value)}
                >
                  {PANEL_LOCALES.map((locale) => (
                    <option key={locale} value={locale}>
                      {t(`languages.${locale}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField id="theme" label={t('theme')}>
              {(field) => (
                <Select
                  {...field}
                  value={values.theme}
                  onChange={(event) => change('theme', event.target.value)}
                >
                  {THEMES.map((theme) => (
                    <option key={theme} value={theme}>
                      {t(`themes.${theme}`)}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="shortcuts"
              checked={values.shortcuts}
              onCheckedChange={(state) => toggleShortcuts(state === true)}
            />
            <label htmlFor="shortcuts" className="text-sm">
              {t('shortcuts')}
            </label>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('password')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id="current"
            label={t('currentPassword')}
            hint={t('currentPasswordHint')}
            error={errorText('current')}
          >
            {(field) => (
              <Input
                {...field}
                type="password"
                autoComplete="current-password"
                value={values.current}
                onChange={(event) => change('current', event.target.value)}
              />
            )}
          </FormField>
          <FormField id="next" label={t('newPassword')} error={errorText('next')}>
            {(field) => (
              <Input
                {...field}
                type="password"
                autoComplete="new-password"
                value={values.next}
                onChange={(event) => change('next', event.target.value)}
              />
            )}
          </FormField>
          <PasswordStrength password={values.next} />
          <FormField id="repeat" label={t('repeatPassword')} error={errorText('repeat')}>
            {(field) => (
              <Input
                {...field}
                type="password"
                autoComplete="new-password"
                value={values.repeat}
                onChange={(event) => change('repeat', event.target.value)}
              />
            )}
          </FormField>
        </CardContent>
      </Card>
      <SaveBar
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
