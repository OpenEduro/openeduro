'use client';

import { ZOOM_SCOPES, type CalendarService } from '@openeduro/booking/rules';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  FormField,
  Input,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefCallback,
} from 'react';
import { useFormStatus } from 'react-dom';
import {
  ZOOM_FIELDS,
  zoomErrors,
  type CalendarNotice,
  type ZoomValues,
} from '../../../../../../lib/calendar-forms';
import { INTEGRATIONS_SETTINGS_PATH } from '../../../../../../lib/settings-paths';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import {
  connectGoogleAction,
  connectZoomAction,
  disconnectCalendarAction,
} from './calendar-actions';

/** A connected service as the page sends it: never its keys. Times are the platform's, as text. */
export interface ServiceView {
  account: string;
  connectedAt: string;
  broken: boolean;
  silentSince: string | null;
}

/** "Kalendarz i spotkania" (mockup SettingsIntegrations, ADR 0059): Google and Zoom, each connected on its own. */
export function CalendarServices({
  google,
  zoom,
  waiting,
  googleAvailable,
  result,
}: {
  google: ServiceView | null;
  zoom: ServiceView | null;
  /** Upcoming meetings a service has not taken yet. */
  waiting: number;
  /** The installation has its own Google app. */
  googleAvailable: boolean;
  /** How the way to Google and back ended, when the creator just came from there. */
  result: 'connected' | CalendarNotice | null;
}) {
  const t = useTranslations('web.settings.integrations.calendar');
  const [zoomOpen, setZoomOpen] = useState(false);
  const [leaving, setLeaving] = useState<CalendarService | null>(null);
  /** Where the focus goes when a dialog closes: what opened it, or the service's name once it is disconnected. */
  const focusNext = useRef<HTMLElement | null>(null);
  const headings = useRef<Partial<Record<CalendarService, HTMLHeadingElement | null>>>({});
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!result) return;
    // On the page from its start, the message would not be announced by itself.
    outcome.current?.focus();
    // Read once: a reload does not say it again. Later than this effect, so that the router is there to take note.
    const timer = setTimeout(() => {
      window.history.replaceState(null, '', INTEGRATIONS_SETTINGS_PATH);
    });
    return () => clearTimeout(timer);
  }, [result]);
  const open = (event: { currentTarget: HTMLElement }, next: () => void) => {
    focusNext.current = event.currentTarget;
    next();
  };
  const focusBack = (event: Event) => {
    event.preventDefault();
    focusNext.current?.focus();
  };
  const broken = google?.broken || zoom?.broken;
  return (
    <div className="flex flex-col gap-4">
      {result ? (
        <div ref={outcome} tabIndex={-1} className="outline-none">
          <Alert tone={result === 'connected' ? 'success' : 'error'}>
            {result === 'connected'
              ? t('googleConnected')
              : t(`notices.${result}`, { service: 'Google' })}
          </Alert>
        </div>
      ) : null}
      {waiting > 0 ? (
        <Alert tone={broken ? 'error' : 'info'}>
          {t(broken ? 'waitingBroken' : 'waiting', { count: waiting })}
        </Alert>
      ) : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        <Service
          name={t('google')}
          description={t('googleDescription')}
          heading={(element) => {
            headings.current.google = element;
          }}
          view={google}
        >
          {googleAvailable ? (
            <form action={connectGoogleAction}>
              <GoogleButton again={google !== null} />
            </form>
          ) : (
            <p className="max-w-prose text-sm text-text-secondary">{t('googleUnavailable')}</p>
          )}
          {google ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('disconnectOf', { service: t('google') })}
              onClick={(event) => open(event, () => setLeaving('google'))}
            >
              {t('disconnect')}
            </Button>
          ) : null}
        </Service>
        <Service
          name={t('zoom')}
          description={t('zoomDescription')}
          heading={(element) => {
            headings.current.zoom = element;
          }}
          view={zoom}
        >
          <Button
            variant={zoom ? 'outline' : 'primary'}
            size="sm"
            aria-haspopup="dialog"
            onClick={(event) => open(event, () => setZoomOpen(true))}
          >
            {t(zoom ? 'zoomChange' : 'zoomConnect')}
          </Button>
          {zoom ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('disconnectOf', { service: t('zoom') })}
              onClick={(event) => open(event, () => setLeaving('zoom'))}
            >
              {t('disconnect')}
            </Button>
          ) : null}
        </Service>
      </ul>
      <p className="text-sm text-text-secondary">{t('privacy')}</p>
      <Dialog
        open={zoomOpen}
        onOpenChange={setZoomOpen}
        onCloseAutoFocus={focusBack}
        title={t('zoomTitle')}
        closeLabel={t('close')}
      >
        <ZoomForm account={zoom?.account ?? ''} onClose={() => setZoomOpen(false)} />
      </Dialog>
      <DisconnectDialog
        service={leaving}
        onClose={() => setLeaving(null)}
        onDisconnected={(service) => {
          focusNext.current = headings.current[service] ?? null;
        }}
        onCloseAutoFocus={focusBack}
      />
    </div>
  );
}

function GoogleButton({ again }: { again: boolean }) {
  const t = useTranslations('web.settings.integrations.calendar');
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant={again ? 'outline' : 'primary'}
      size="sm"
      aria-disabled={pending || undefined}
      onClick={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      {t(pending ? 'googleOpening' : again ? 'googleAgain' : 'googleConnect')}
    </Button>
  );
}

function Service({
  name,
  description,
  heading,
  view,
  children,
}: {
  name: string;
  description: string;
  heading: RefCallback<HTMLHeadingElement>;
  view: ServiceView | null;
  children: ReactNode;
}) {
  const t = useTranslations('web.settings.integrations.calendar');
  const warning = view?.broken
    ? t('broken')
    : view?.silentSince
      ? t('silent', { since: view.silentSince })
      : null;
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 ref={heading} tabIndex={-1} className="font-medium outline-none">
            {name}
          </h3>
          {view ? (
            <Badge variant={view.broken ? 'danger' : 'success'}>
              {t(view.broken ? 'badgeBroken' : 'badgeConnected')}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-text-secondary">{description}</p>
        {view ? (
          <p className="text-sm break-words">
            {t('account', { account: view.account, date: view.connectedAt })}
          </p>
        ) : null}
        {warning ? <p className="text-sm text-danger-foreground">{warning}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

const ZOOM_GUIDE = 'https://developers.zoom.us/docs/internal-apps/create/';

/** The three keys of the creator's own Zoom app, checked with Zoom before they are saved. */
function ZoomForm({ account, onClose }: { account: string; onClose: () => void }) {
  const t = useTranslations('web.settings.integrations.calendar');
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState<ZoomValues>({
    accountId: account,
    clientId: '',
    clientSecret: '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<CalendarNotice>();
  const [pending, setPending] = useState(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = submitted ? zoomErrors(values) : {};

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(zoomErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    setPending(true);
    const result = await connectZoomAction(values).catch(() => null);
    setPending(false);
    if (!result?.ok) {
      setNotice(result?.notice ?? 'unexpected');
      return;
    }
    snackbar.show(t('zoomConnected'));
    onClose();
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={connect}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`, { service: 'Zoom' })}</Alert> : null}
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-text-secondary">
        <li>
          {t.rich('zoomSteps.app', {
            guide: (chunks) => (
              <a
                href={ZOOM_GUIDE}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary underline"
              >
                {chunks}
              </a>
            ),
          })}
        </li>
        <li>
          {t('zoomSteps.scopes')}
          {ZOOM_SCOPES.map((scope) => (
            <code key={scope} className="block font-mono text-xs break-all text-text-primary">
              {scope}
            </code>
          ))}
        </li>
        <li>{t('zoomSteps.activate')}</li>
      </ol>
      {ZOOM_FIELDS.map((field) => {
        const error = errors[field];
        return (
          <FormField
            key={field}
            id={`${ids}-${field}`}
            label={<RequiredLabel>{t(`fields.${field}`)}</RequiredLabel>}
            hint={error || field !== 'clientSecret' ? undefined : t('secretHint')}
            {...(error ? { error: t(`errors.${error}`) } : {})}
          >
            {(props) => (
              <Input
                {...props}
                required
                type={field === 'clientSecret' ? 'password' : 'text'}
                // Never saved by the browser, nor filled in from another site's password.
                autoComplete={field === 'clientSecret' ? 'new-password' : 'off'}
                spellCheck={false}
                className="font-mono"
                value={values[field]}
                onChange={(event) => {
                  const { value } = event.target;
                  setValues((current) => ({ ...current, [field]: value }));
                }}
              />
            )}
          </FormField>
        );
      })}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit" aria-disabled={pending || undefined}>
          {t(pending ? 'checking' : 'connect')}
        </Button>
      </div>
    </form>
  );
}

function DisconnectDialog({
  service,
  onClose,
  onDisconnected,
  onCloseAutoFocus,
}: {
  service: CalendarService | null;
  onClose: () => void;
  onDisconnected: (service: CalendarService) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.settings.integrations.calendar');
  const snackbar = useSnackbar();
  const [notice, setNotice] = useState<CalendarNotice>();
  const [pending, setPending] = useState(false);
  // Kept while the dialog fades out.
  const [shown, setShown] = useState<CalendarService>('google');
  if (service && service !== shown) {
    setShown(service);
    setNotice(undefined);
  }
  const close = () => {
    setNotice(undefined);
    onClose();
  };

  async function disconnect() {
    if (pending || !service) return;
    setPending(true);
    setNotice(undefined);
    const result = await disconnectCalendarAction(service).catch(() => null);
    setPending(false);
    if (!result?.ok) return setNotice(result?.notice ?? 'unexpected');
    onDisconnected(service);
    snackbar.show(t('disconnected', { service: t(service) }));
    close();
  }

  return (
    <Dialog
      open={service !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('disconnectTitle', { service: t(shown) })}
      description={t(`disconnectDescription.${shown}`)}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void disconnect()}
            aria-disabled={pending || undefined}
          >
            {t('disconnect')}
          </Button>
        </>
      }
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`, { service: t(shown) })}</Alert> : null}
    </Dialog>
  );
}
