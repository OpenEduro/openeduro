'use client';

import { BUNNY_KEYS, VIDEO_PROVIDERS, type BunnyKey } from '@openeduro/video/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  RadioCards,
  SaveBar,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  videoSettingsErrors,
  type VideoSettingsError,
  type VideoSettingsErrors,
  type VideoSettingsField,
  type VideoSettingsNotice,
  type VideoSettingsValues,
} from '../../../../../../lib/media-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { saveVideoSettingsAction } from './actions';

const NO_KEYS = { apiKey: '', readOnlyKey: '', tokenKey: '' } as const;

function without(errors: VideoSettingsErrors, field: VideoSettingsField): VideoSettingsErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
}

/**
 * The form of mockup `SettingsVideo` with the developer's changes (ADR 0025): the installation's storage or the
 * creator's own Bunny library with its five values; no hosted option, spending cap or Cloudflare. Saved keys are never
 * shown: their fields start empty and keep the saved key when left so.
 */
export function VideoSettingsForm({
  saved,
  keysSaved,
  webhookUrl,
  watch,
}: {
  saved: VideoSettingsValues;
  keysSaved: boolean;
  webhookUrl: string;
  watch: { hours: number; month: number } | null;
}) {
  const t = useTranslations('web.settings.video');
  const ids = useId();
  const snackbar = useSnackbar();
  const [values, setValues] = useState(saved);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<VideoSettingsErrors>({});
  const [notice, setNotice] = useState<VideoSettingsNotice>();
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: VideoSettingsErrors = {
    ...(submitted ? videoSettingsErrors(values, keysSaved) : {}),
    ...serverErrors,
  };
  const errorText = (error: VideoSettingsError | undefined) =>
    error ? t(`errors.${error.key}`, error.values) : undefined;

  function change(next: Partial<VideoSettingsValues>) {
    setValues((current) => ({ ...current, ...next }));
    setDone(false);
    setServerErrors((current) =>
      (Object.keys(next) as VideoSettingsField[]).reduce(without, current),
    );
  }

  function cancel() {
    setValues(saved);
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setDone(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setDone(false);
    if (Object.keys(videoSettingsErrors(values, keysSaved)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveVideoSettingsAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      // Saved keys are not shown again.
      setValues((current) => ({ ...current, ...NO_KEYS }));
      setSubmitted(false);
      setDone(true);
      return;
    }
    const failure = result?.failure ?? { kind: 'notice', notice: 'unexpected' };
    if (failure.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure.notice);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      snackbar.show(t('copied'));
    } catch {
      // Without clipboard access the address stays selectable in its field.
      snackbar.show(t('copyFailed'));
    }
  }

  const keyField = (key: BunnyKey) => {
    const error = errorText(errors[key]);
    const hint = [t(`${key}Hint`), keysSaved ? t('keySaved') : null].filter(Boolean).join(' ');
    return (
      <FormField
        key={key}
        id={`${ids}-${key}`}
        label={keysSaved ? t(key) : <RequiredLabel>{t(key)}</RequiredLabel>}
        hint={error ? undefined : hint}
        error={error}
      >
        {(field) => (
          <Input
            {...field}
            type="password"
            autoComplete="off"
            spellCheck={false}
            required={!keysSaved}
            value={values[key]}
            onChange={(event) => change({ [key]: event.target.value })}
            className="font-mono"
          />
        )}
      </FormField>
    );
  };

  const libraryError = errorText(errors.libraryId);
  const hostError = errorText(errors.cdnHost);

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <Card aria-labelledby={`${ids}-operator`}>
        <CardHeader>
          <CardTitle id={`${ids}-operator`}>{t('operator')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <fieldset>
            <legend id={`${ids}-source`} className="mb-2 text-sm font-medium text-text-primary">
              <RequiredLabel>{t('source')}</RequiredLabel>
            </legend>
            <RadioCards
              aria-labelledby={`${ids}-source`}
              value={values.provider}
              onValueChange={(next) => {
                const provider = VIDEO_PROVIDERS.find((item) => item === next);
                if (provider) change({ provider });
              }}
              options={VIDEO_PROVIDERS.map((provider) => ({
                value: provider,
                title: t(`providers.${provider}.title`),
                description: t(`providers.${provider}.description`),
              }))}
              className="sm:grid-cols-2"
            />
          </fieldset>
          {values.provider === 'bunny' ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={`${ids}-libraryId`}
                  label={<RequiredLabel>{t('libraryId')}</RequiredLabel>}
                  error={libraryError}
                >
                  {(field) => (
                    <Input
                      {...field}
                      required
                      inputMode="numeric"
                      autoComplete="off"
                      value={values.libraryId}
                      onChange={(event) => change({ libraryId: event.target.value })}
                    />
                  )}
                </FormField>
                <FormField
                  id={`${ids}-cdnHost`}
                  label={<RequiredLabel>{t('cdnHost')}</RequiredLabel>}
                  error={hostError}
                >
                  {(field) => (
                    <Input
                      {...field}
                      required
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('cdnHostPlaceholder')}
                      value={values.cdnHost}
                      onChange={(event) => change({ cdnHost: event.target.value })}
                    />
                  )}
                </FormField>
              </div>
              {BUNNY_KEYS.map(keyField)}
              <FormField id={`${ids}-webhook`} label={t('webhook')} hint={t('webhookHint')}>
                {(field) => (
                  <span className="flex gap-2">
                    <Input
                      {...field}
                      readOnly
                      value={webhookUrl}
                      onFocus={(event) => event.target.select()}
                      className="font-mono"
                    />
                    <Button variant="outline" onClick={copy} className="shrink-0">
                      {t('copy')}
                    </Button>
                  </span>
                )}
              </FormField>
              {watch ? (
                <p className="text-sm font-medium">
                  {t('watchHours', { hours: watch.hours, month: String(watch.month) })}
                </p>
              ) : null}
            </>
          ) : null}
          <p className="text-sm text-text-secondary">{t('switching')}</p>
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
