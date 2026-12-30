'use client';

import { LEGAL_DOCUMENTS, type LegalDocument } from '@openeduro/consents/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  SaveBar,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { legalErrors, type LegalErrors, type LegalValues } from '../../../../../../lib/legal-forms';
import { saveLegalSettingsAction } from './actions';

/**
 * The addresses of the terms and the privacy policy (ADR 0042). Without any the shop still sells, only without the
 * checkbox: the screen says so, and says when a chosen page is no longer published.
 */
export function LegalSettingsForm({
  saved,
  unpublished,
  pages,
}: {
  saved: LegalValues;
  /** Saved links whose page visitors cannot open any more. */
  unpublished: readonly LegalDocument[];
  /** Addresses of the platform's published pages, suggested while typing. */
  pages: readonly string[];
}) {
  const t = useTranslations('web.settings.legal');
  const ids = useId();
  const [values, setValues] = useState(saved);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<LegalErrors>({});
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // An edit made while a save is on its way was not part of it.
  const changedRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: LegalErrors = { ...(submitted ? legalErrors(values) : {}), ...serverErrors };

  function change(document: LegalDocument, value: string) {
    changedRef.current = true;
    setValues((current) => ({ ...current, [document]: value }));
    setServerErrors({});
    setDone(false);
  }

  function cancel() {
    // The values on their way become the saved ones; there is nothing to go back to yet.
    if (pendingRef.current) return;
    setValues(saved);
    setSubmitted(false);
    setServerErrors({});
    setFailed(false);
    setDone(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setFailed(false);
    setDone(false);
    if (Object.keys(legalErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    changedRef.current = false;
    setPending(true);
    const result = await saveLegalSettingsAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSubmitted(false);
      setDone(!changedRef.current);
    } else if (result?.fields) {
      setServerErrors(result.fields);
      focusFirstInvalid();
    } else {
      setFailed(true);
    }
  }

  const empty = LEGAL_DOCUMENTS.every((document) => saved[document] === '');
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {failed ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
      {empty ? <Alert tone="info">{t('none')}</Alert> : null}
      {unpublished.map((document) => (
        <Alert key={document} tone="info">
          {t(`gone.${document}`)}
        </Alert>
      ))}
      <Card aria-labelledby={`${ids}-documents`}>
        <CardHeader>
          <CardTitle id={`${ids}-documents`}>{t('documents')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t('description')}</p>
          {LEGAL_DOCUMENTS.map((document) => {
            const error = errors[document];
            const text = error ? t(`errors.${error.key}`, error.values) : undefined;
            return (
              <FormField
                key={document}
                id={document}
                label={t(document)}
                hint={text ? undefined : t('hint')}
                error={text}
              >
                {(field) => (
                  <Input
                    {...field}
                    inputMode="url"
                    autoComplete="off"
                    list={pages.length > 0 ? `${ids}-pages` : undefined}
                    value={values[document]}
                    onChange={(event) => change(document, event.target.value)}
                  />
                )}
              </FormField>
            );
          })}
          <datalist id={`${ids}-pages`}>
            {pages.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-marketing`}>
        <CardHeader>
          <CardTitle id={`${ids}-marketing`}>{t('marketing')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-text-secondary">{t('marketingText')}</p>
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('save')}
        extra={
          <>
            <span role="status" className="text-sm font-medium text-success-foreground">
              {done ? t('saved') : null}
            </span>
            <Button variant="ghost" onClick={cancel}>
              {t('cancel')}
            </Button>
          </>
        }
      />
    </form>
  );
}
