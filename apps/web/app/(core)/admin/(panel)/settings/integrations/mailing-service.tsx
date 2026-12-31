'use client';

import {
  MAILING_PROVIDERS,
  type MailingList,
  type MailingProvider,
} from '@openeduro/mailing/rules';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  RadioCards,
  SaveBar,
  Select,
  cn,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  emptyMailing,
  mailingErrors,
  type MailingErrors,
  type MailingFailure,
  type MailingField,
  type MailingNotice,
  type MailingValues,
} from '../../../../../../lib/mailing-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { connectMailingAction, disconnectMailingAction, testMailingAction } from './actions';

/** The connected service as the page sends it: never its key. */
export interface MailingView {
  provider: MailingProvider;
  account: string | null;
  list: MailingList | null;
  verifiedAt: string;
  broken: boolean;
  webhook: boolean;
}
interface People {
  active: number;
  waiting: number;
  refused: number;
}

const NONE = 'none';

/** "Mailing" (mockup SettingsIntegrations, ADR 0048): the creator's mailing service, one at a time. */
export function MailingService({
  connection,
  people,
  timeZone,
  headingId,
}: {
  connection: MailingView | null;
  people: People;
  timeZone: string;
  headingId: string;
}) {
  const t = useTranslations('web.settings.integrations.mailing');
  const [editing, setEditing] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  // Where the focus goes once the section shows the connected service again (after connecting or cancelling).
  const focusChange = useRef(false);
  useEffect(() => {
    if (!focusChange.current || !changeButton.current) return;
    focusChange.current = false;
    changeButton.current.focus();
  }, [connection, editing]);
  const showConnected = () => {
    focusChange.current = true;
    setEditing(false);
  };
  return (
    <div className="flex flex-col gap-4">
      {connection && !editing ? (
        <Connected
          connection={connection}
          people={people}
          timeZone={timeZone}
          headingId={headingId}
          changeButton={changeButton}
          onChange={() => setEditing(true)}
        />
      ) : (
        <MailingForm
          saved={connection}
          headingId={headingId}
          onCancel={connection ? showConnected : null}
          onConnected={showConnected}
        />
      )}
      <p className="text-sm text-text-secondary">{t('privacy')}</p>
    </div>
  );
}

function Connected({
  connection,
  people,
  timeZone,
  headingId,
  changeButton,
  onChange,
}: {
  connection: MailingView;
  people: People;
  timeZone: string;
  headingId: string;
  changeButton: React.RefObject<HTMLButtonElement | null>;
  onChange: () => void;
}) {
  const t = useTranslations('web.settings.integrations.mailing');
  const format = useFormatter();
  const [disconnecting, setDisconnecting] = useState(false);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const provider = t(connection.provider);
  return (
    <>
      {connection.broken ? <Alert tone="error">{t('broken', { provider })}</Alert> : null}
      {connection.webhook ? null : <Alert tone="info">{t('noWebhook', { provider })}</Alert>}
      {people.refused > 0 ? (
        <Alert tone="info">{t('refused', { provider, count: people.refused })}</Alert>
      ) : null}
      <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
        <p className={cn('font-medium', !connection.broken && 'text-success-foreground')}>
          {t('connected', { provider })}
        </p>
        <ul className="flex flex-col gap-1 text-sm text-text-secondary">
          {connection.account ? <li>{t('accountLine', { account: connection.account })}</li> : null}
          {connection.list ? <li>{t('listLine', { list: connection.list.name })}</li> : null}
          <li>{t('active', { count: people.active })}</li>
          {people.waiting > 0 ? <li>{t('waiting', { count: people.waiting })}</li> : null}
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
          <Button ref={changeButton} variant="outline" onClick={onChange}>
            {t('change')}
          </Button>
          <Button ref={disconnectButton} variant="ghost" onClick={() => setDisconnecting(true)}>
            {t('disconnect')}
          </Button>
        </div>
      </div>
      <DisconnectDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        provider={provider}
        returnFocus={(disconnected) => {
          // Disconnected: the form replaces the button.
          if (disconnected) document.getElementById(headingId)?.focus();
          else disconnectButton.current?.focus();
        }}
      />
    </>
  );
}

type Tested = { subscribers: number; lists: MailingList[] };

function MailingForm({
  saved,
  headingId,
  onCancel,
  onConnected,
}: {
  saved: MailingView | null;
  headingId: string;
  onCancel: (() => void) | null;
  onConnected: () => void;
}) {
  const t = useTranslations('web.settings.integrations.mailing');
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<MailingValues>(() => ({
    ...emptyMailing(),
    provider: saved?.provider ?? '',
    account: saved?.account ?? '',
    listId: saved?.list?.id ?? '',
  }));
  const [errors, setErrors] = useState<MailingErrors>({});
  const [notice, setNotice] = useState<MailingNotice>();
  const [pending, setPending] = useState<'test' | 'connect'>();
  const [tested, setTested] = useState<Tested>();
  /** The newest change: an answer about older values is not shown. */
  const version = useRef(0);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const { provider } = values;
  const keyKept = saved !== null && saved.provider === provider;
  const lists = tested?.lists ?? (keyKept && saved.list ? [saved.list] : []);
  const errorText = (field: MailingField) => {
    const error = errors[field];
    return error ? t(`errors.${error}`) : undefined;
  };

  function change(next: Partial<MailingValues>) {
    version.current += 1;
    // Another service: the key typed for the one before is not kept.
    setValues((current) => ({
      ...current,
      ...(next.provider === undefined ? {} : { apiKey: '', listId: '' }),
      ...next,
    }));
    setErrors({});
    setNotice(undefined);
    // What was tested was the key and the account before.
    if (!('listId' in next)) setTested(undefined);
  }

  /** Checks the values, sends them, and shows why it failed; null when it did or was not sent. */
  async function send<T extends { ok: true }>(
    to: 'test' | 'connect',
    action: (values: MailingValues) => Promise<T | { ok: false; failure: MailingFailure }>,
  ): Promise<T | null> {
    if (pending) return null;
    setNotice(undefined);
    const found = mailingErrors(values, saved, to);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstInvalid();
      return null;
    }
    setPending(to);
    const sent = version.current;
    const result = await action(values).catch(() => null);
    setPending(undefined);
    if (sent !== version.current && to === 'test') return null;
    if (result?.ok) return result;
    const failure: MailingFailure = result?.failure ?? { notice: 'unexpected' };
    if ('fields' in failure) {
      setErrors(failure.fields);
      focusFirstInvalid();
    } else setNotice(failure.notice);
    return null;
  }

  async function test() {
    setTested(undefined);
    const result = await send('test', testMailingAction);
    if (!result) return;
    setTested(result);
    // A list of another account is not offered; the only one is chosen.
    setValues((current) => ({
      ...current,
      listId: result.lists.some(({ id }) => id === current.listId)
        ? current.listId
        : ((result.lists.length === 1 ? result.lists[0]?.id : null) ?? ''),
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!provider || !(await send('connect', connectMailingAction))) return;
    snackbar.show(t('saved', { provider: t(provider) }));
    onConnected();
  }

  const listField = lists.length > 0;
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending ? true : undefined}
      aria-labelledby={headingId}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <fieldset className="flex flex-col gap-1.5">
        <legend id={`${ids}-provider`} className="mb-2 text-sm font-medium">
          {t('provider')}
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-provider`}
          value={provider || NONE}
          onValueChange={(next) =>
            change({ provider: MAILING_PROVIDERS.find((each) => each === next) ?? '' })
          }
          options={[
            ...MAILING_PROVIDERS.map((each) => ({
              value: each,
              title: t(each),
              description: t(`${each}Description`),
            })),
            // A connected service is left with "Rozłącz".
            ...(saved
              ? []
              : [{ value: NONE, title: t('none'), description: t('noneDescription') }]),
          ]}
          className="sm:grid-cols-3"
        />
      </fieldset>
      {provider === 'activecampaign' ? (
        <FormField
          id={`${ids}-account`}
          label={<RequiredLabel>{t('account')}</RequiredLabel>}
          hint={errors.account ? undefined : t('accountHint')}
          error={errorText('account')}
        >
          {(props) => (
            <Input
              {...props}
              required
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              value={values.account}
              onChange={(event) => change({ account: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
      {provider ? (
        <>
          <FormField
            id={`${ids}-key`}
            label={keyKept ? t('apiKey') : <RequiredLabel>{t('apiKey')}</RequiredLabel>}
            hint={errors.apiKey ? undefined : t(keyKept ? 'keySaved' : 'apiKeyHint')}
            error={errorText('apiKey')}
          >
            {(props) => (
              <Input
                {...props}
                type="password"
                required={!keyKept}
                // Never saved by the browser, nor filled in from another site's password.
                autoComplete="new-password"
                spellCheck={false}
                className="font-mono"
                value={values.apiKey}
                onChange={(event) => change({ apiKey: event.target.value })}
              />
            )}
          </FormField>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              onClick={() => void test()}
              aria-disabled={pending ? true : undefined}
            >
              {t('test')}
            </Button>
            <p role="status" className="text-sm font-medium text-success-foreground">
              {pending === 'test' ? (
                <span className="font-normal text-text-secondary">{t('testing')}</span>
              ) : tested ? (
                <>
                  <span aria-hidden="true">✓ </span>
                  {t('tested', { count: tested.subscribers })}
                </>
              ) : null}
            </p>
          </div>
        </>
      ) : null}
      {provider === 'activecampaign' ? (
        <FormField
          id={`${ids}-list`}
          label={<RequiredLabel>{t('list')}</RequiredLabel>}
          hint={errors.listId ? undefined : t(listField ? 'listHint' : 'listUntested')}
          error={errorText('listId')}
        >
          {(props) => (
            <Select
              {...props}
              required
              value={values.listId}
              onChange={(event) => change({ listId: event.target.value })}
            >
              <option value="">{t('listPlaceholder')}</option>
              {lists.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      {provider ? (
        <SaveBar
          saveLabel={t('connect')}
          {...(onCancel
            ? {
                extra: (
                  <Button variant="ghost" onClick={onCancel}>
                    {t('cancel')}
                  </Button>
                ),
              }
            : {})}
        />
      ) : null}
    </form>
  );
}

function DisconnectDialog({
  open,
  onOpenChange,
  provider,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: string;
  /** The dialog has no trigger: it gives the focus back itself, told whether the service was disconnected. */
  returnFocus: (disconnected: boolean) => void;
}) {
  const t = useTranslations('web.settings.integrations.mailing');
  const snackbar = useSnackbar();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const done = useRef(false);
  const toggle = (next: boolean) => {
    setFailed(false);
    onOpenChange(next);
  };

  async function disconnect() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    done.current = await disconnectMailingAction().catch(() => false);
    setPending(false);
    if (!done.current) {
      setFailed(true);
      return;
    }
    toggle(false);
    snackbar.show(t('disconnected'));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={toggle}
      title={t('disconnectTitle', { provider })}
      description={t('disconnectDescription')}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus(done.current);
        done.current = false;
      }}
      footer={
        <>
          <Button variant="ghost" onClick={() => toggle(false)}>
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
