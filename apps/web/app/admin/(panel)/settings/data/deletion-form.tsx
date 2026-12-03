'use client';

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  ErrorSummary,
  FormField,
  Input,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { deletionErrors, type DeletionErrors } from '../../../../../lib/privacy-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { requestDeletion } from './actions';

/**
 * "Usuń konto" from mockup `DataPrivacy`: the form opens only after "Chcę usunąć konto", then asks for the
 * platform name and the acknowledgement (ADR 0015).
 */
export function DeletionForm({ platformName }: { platformName: string }) {
  const t = useTranslations('web.privacy');
  const tError = useTranslations('web.privacy.errors');
  const [open, setOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<DeletionErrors>({});
  const [failure, setFailure] = useState<'forbidden' | 'unexpected'>();
  const [summaryFocus, setSummaryFocus] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const values = { confirmName, acknowledged };
  const errors: DeletionErrors = {
    ...(submitted ? deletionErrors(values, platformName) : {}),
    ...serverErrors,
  };
  const errorList = (['confirmName', 'acknowledged'] as const).flatMap((field) => {
    const error = errors[field];
    return error ? [{ fieldId: field, message: tError(error.key) }] : [];
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setServerErrors({});
    if (Object.keys(deletionErrors(values, platformName)).length > 0) {
      setSummaryFocus((count) => count + 1);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure(undefined);
    const result = await requestDeletion(values).catch(() => null);
    if (result?.ok) {
      // The panel closes for this platform: a full load shows the scheduled state.
      window.location.assign('/admin/settings/data');
      return;
    }
    if (result && 'fields' in result) {
      setServerErrors(result.fields);
      setSummaryFocus((count) => count + 1);
    } else {
      setFailure(result ? result.failure : 'unexpected');
    }
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <Card aria-labelledby="delete-title">
      <CardHeader>
        <CardTitle id="delete-title">{t('delete.title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-text-secondary">{t('delete.description')}</p>
        <div className="flex items-center gap-2">
          <Checkbox
            id="delete-open"
            checked={open}
            aria-expanded={open}
            aria-controls="delete-form"
            onCheckedChange={(state) => setOpen(state === true)}
          />
          <label htmlFor="delete-open" className="text-sm font-medium">
            {t('delete.confirmToggle')}
          </label>
        </div>
        {open ? (
          <form
            id="delete-form"
            noValidate
            onSubmit={submit}
            aria-busy={pending || undefined}
            className="flex flex-col gap-4"
          >
            {submitted && errorList.length > 0 ? (
              <ErrorSummary
                title={t('summary', { count: errorList.length })}
                errors={errorList}
                focusKey={summaryFocus}
              />
            ) : null}
            {failure ? <Alert tone="error">{tError(failure)}</Alert> : null}
            <FormField
              id="confirmName"
              label={
                <RequiredLabel>{t('delete.platformName', { name: platformName })}</RequiredLabel>
              }
              error={errors.confirmName ? tError(errors.confirmName.key) : undefined}
            >
              {(field) => (
                <Input
                  {...field}
                  required
                  autoComplete="off"
                  value={confirmName}
                  onChange={(event) => setConfirmName(event.target.value)}
                />
              )}
            </FormField>
            <div className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <Checkbox
                  id="acknowledged"
                  checked={acknowledged}
                  aria-invalid={errors.acknowledged ? true : undefined}
                  aria-describedby={errors.acknowledged ? 'acknowledged-error' : undefined}
                  onCheckedChange={(state) => setAcknowledged(state === true)}
                />
                <label htmlFor="acknowledged" className="text-sm">
                  {t('delete.acknowledge')}
                </label>
              </div>
              {errors.acknowledged ? (
                <p id="acknowledged-error" className="text-sm text-danger-foreground">
                  {tError(errors.acknowledged.key)}
                </p>
              ) : null}
            </div>
            <div>
              <Button type="submit" variant="destructive" aria-disabled={pending || undefined}>
                {t('delete.submit')}
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
