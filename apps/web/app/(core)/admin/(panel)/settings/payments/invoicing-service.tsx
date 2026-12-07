'use client';

import {
  INVOICING_PROVIDERS,
  PROVIDER_SECRETS,
  providerIssuesBills,
  type InvoicingProvider,
} from '@openeduro/invoicing/rules';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormField,
  Input,
  RadioCards,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  CONNECTION_FIELDS,
  connectionErrors,
  emptyConnection,
  type ConnectionErrors,
  type ConnectionField,
  type ConnectionNotice,
  type ConnectionValues,
} from '../../../../../../lib/invoicing-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { connectInvoicingAction, disconnectInvoicingAction } from './invoicing-actions';

/** The connected service as the page sends it: never its keys. */
export interface ConnectionView {
  provider: InvoicingProvider;
  account: string | null;
  sandbox: boolean;
  /** ISO time of the last check of its keys. */
  verifiedAt: string;
}

const SECRET_FIELDS = new Set<ConnectionField>(Object.values(PROVIDER_SECRETS).flat());

/**
 * "Program do faktur" (PLAN 3 invoicing, ADR 0033): the invoicing service that issues the platform's documents
 * (Fakturownia, inFakt or wFirma), connected with keys the service checks before they are sealed. The saved keys are
 * never shown; their fields stay empty to keep them. OpenEduro never talks to KSeF: the service does.
 */
export function InvoicingService({
  connection,
  sellerIssuesBills,
  timeZone,
}: {
  connection: ConnectionView | null;
  /** An unregistered seller: its documents are bills, which inFakt does not issue. */
  sellerIssuesBills: boolean;
  timeZone: string;
}) {
  const t = useTranslations('web.settings.invoicing.service');
  const tInvoicing = useTranslations('invoicing');
  const format = useFormatter();
  const [editing, setEditing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex flex-col gap-4">
      {connection && !editing ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <p className="font-medium text-success-foreground">
            {t('connected', { provider: tInvoicing(`providers.${connection.provider}`) })}
          </p>
          <ul className="flex flex-col gap-1 text-sm text-text-secondary">
            {connection.account ? <li>{t('account', { account: connection.account })}</li> : null}
            {connection.sandbox ? <li>{t('sandboxOn')}</li> : null}
            <li>
              {t('verifiedAt', {
                date: format.dateTime(new Date(connection.verifiedAt), {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone,
                }),
              })}
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button ref={changeButton} variant="outline" onClick={() => setEditing(true)}>
              {t('change')}
            </Button>
            <Button variant="ghost" onClick={() => setDisconnecting(true)}>
              {t('disconnect')}
            </Button>
          </div>
          <DisconnectDialog
            open={disconnecting}
            onOpenChange={setDisconnecting}
            provider={tInvoicing(`providers.${connection.provider}`)}
          />
        </div>
      ) : (
        <ConnectionForm
          saved={connection}
          sellerIssuesBills={sellerIssuesBills}
          onCancel={
            connection
              ? () => {
                  setEditing(false);
                  // Back on the connected state: the focus returns to the button that opened the form.
                  requestAnimationFrame(() => changeButton.current?.focus());
                }
              : null
          }
          onConnected={() => setEditing(false)}
        />
      )}
      <p className="text-sm text-text-secondary">{t('ksef')}</p>
    </div>
  );
}

function ConnectionForm({
  saved,
  sellerIssuesBills,
  onCancel,
  onConnected,
}: {
  saved: ConnectionView | null;
  sellerIssuesBills: boolean;
  onCancel: (() => void) | null;
  onConnected: () => void;
}) {
  const t = useTranslations('web.settings.invoicing.service');
  const tInvoicing = useTranslations('invoicing');
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<ConnectionValues>(() => ({
    ...emptyConnection(),
    provider: saved?.provider ?? '',
    prefix: saved?.provider === 'fakturownia' ? (saved.account ?? '') : '',
    companyId: saved?.provider === 'wfirma' ? (saved.account ?? '') : '',
    sandbox: saved?.sandbox ?? false,
  }));
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<ConnectionErrors>({});
  const [notice, setNotice] = useState<ConnectionNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const savedProvider = saved ? { provider: saved.provider } : null;
  const errors: ConnectionErrors = {
    ...(submitted ? connectionErrors(values, savedProvider) : {}),
    ...serverErrors,
  };
  const errorText = (field: ConnectionField) => {
    const error = errors[field];
    return error ? t(`errors.${error.key}`) : undefined;
  };
  const provider = values.provider;
  const keysKept = saved !== null && saved.provider === provider;

  function change(next: Partial<ConnectionValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors({});
    setNotice(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(connectionErrors(values, savedProvider)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await connectInvoicingAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('saved', { provider: provider ? tInvoicing(`providers.${provider}`) : '' }));
      onConnected();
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

  const providerError = errorText('provider');
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby="invoicing-service-title"
      className="flex flex-col gap-4"
    >
      {notice ? (
        <Alert tone="error">
          {notice === 'unexpected' ? t('errors.unexpected') : tInvoicing(`errors.${notice}`)}
        </Alert>
      ) : null}
      <fieldset className="flex flex-col gap-1.5">
        <legend id={`${ids}-provider`} className="mb-2 text-sm font-medium">
          <RequiredLabel>{t('provider')}</RequiredLabel>
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-provider`}
          aria-invalid={providerError ? true : undefined}
          aria-describedby={providerError ? `${ids}-provider-error` : undefined}
          value={provider}
          onValueChange={(next) =>
            change({ provider: INVOICING_PROVIDERS.find((each) => each === next) ?? '' })
          }
          options={INVOICING_PROVIDERS.map((each) => ({
            value: each,
            title: tInvoicing(`providers.${each}`),
            description: t(`providerDescriptions.${each}`),
          }))}
          className="sm:grid-cols-3"
        />
        {providerError ? (
          <p id={`${ids}-provider-error`} className="text-sm text-danger-foreground">
            {providerError}
          </p>
        ) : null}
      </fieldset>
      {sellerIssuesBills && provider && !providerIssuesBills(provider) ? (
        <Alert tone="info">{t('billWarning')}</Alert>
      ) : null}
      {provider
        ? CONNECTION_FIELDS[provider].map((field) => {
            const secret = SECRET_FIELDS.has(field);
            const error = errorText(field);
            const optional = secret && keysKept;
            return (
              <FormField
                key={`${provider}-${field}`}
                id={`${ids}-${field}`}
                label={optional ? t(field) : <RequiredLabel>{t(field)}</RequiredLabel>}
                hint={error ? undefined : optional ? t('keySaved') : t(`${field}Hint`)}
                error={error}
              >
                {(props) => (
                  <Input
                    {...props}
                    type={secret ? 'password' : 'text'}
                    required={!optional}
                    autoComplete="off"
                    spellCheck={false}
                    inputMode={field === 'companyId' ? 'numeric' : undefined}
                    className="font-mono"
                    value={values[field]}
                    onChange={(event) => change({ [field]: event.target.value })}
                  />
                )}
              </FormField>
            );
          })
        : null}
      {provider === 'infakt' ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${ids}-sandbox`}
              className="mt-0.5"
              checked={values.sandbox}
              aria-describedby={`${ids}-sandbox-hint`}
              onCheckedChange={(state) => change({ sandbox: state === true })}
            />
            <label htmlFor={`${ids}-sandbox`} className="text-sm">
              {t('sandbox')}
            </label>
          </div>
          <p id={`${ids}-sandbox-hint`} className="text-sm text-text-secondary">
            {t('sandboxHint')}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" aria-disabled={pending || undefined}>
          {t('connect')}
        </Button>
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function DisconnectDialog({
  open,
  onOpenChange,
  provider,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: string;
}) {
  const t = useTranslations('web.settings.invoicing.service');
  const snackbar = useSnackbar();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  async function disconnect() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await disconnectInvoicingAction().catch(() => null);
    setPending(false);
    if (result?.ok) {
      onOpenChange(false);
      snackbar.show(t('disconnected'));
      return;
    }
    setFailed(true);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('disconnectTitle', { provider })}
      description={t('disconnectDescription')}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="destructive" onClick={disconnect} aria-disabled={pending || undefined}>
            {t('disconnect')}
          </Button>
        </>
      }
    >
      {failed ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
    </Dialog>
  );
}
