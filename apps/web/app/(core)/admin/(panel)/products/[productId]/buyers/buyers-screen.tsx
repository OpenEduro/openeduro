'use client';

import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  EmptyState,
  FormField,
  Input,
  Menu,
  useSnackbar,
  type BadgeProps,
} from '@openeduro/ui';
import type { AccessSource } from '@openeduro/products/rules';
import { Download, Search, UserPlus, Users } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { formatMoney } from '../../../../../../../lib/price-forms';
import {
  canRevoke,
  grantErrors,
  matchingBuyers,
  type BuyerNotice,
  type BuyerView,
  type GrantError,
} from '../../../../../../../lib/product-buyers';
import { PRODUCTS_PATH } from '../../../../../../../lib/product-list';
import { useLastPresent } from '../../../../../../../lib/use-last-present';
import { useNow } from '../../../../../../../lib/use-now';
import { grantAccessAction, resendAccessAction, revokeAccessAction } from './actions';

const SOURCE_BADGES: Record<AccessSource, NonNullable<BadgeProps['variant']>> = {
  purchase: 'success',
  manual: 'info',
  free: 'neutral',
};

/** The buyers' list with its search, the grant dialog and each buyer's actions. */
export function BuyersScreen({
  productId,
  buyers,
  timeZone,
  now: serverNow,
  bundle,
}: {
  productId: string;
  /** A bundle's courses stay with a person whose bundle access is revoked: the dialog says so. */
  bundle: boolean;
  buyers: readonly BuyerView[];
  timeZone: string;
  /** The server's render time (ISO): "ended" badges judge by it, so the first render matches the server's. */
  now: string;
}) {
  const t = useTranslations('web.buyers');
  const format = useFormatter();
  const locale = useLocale();
  const snackbar = useSnackbar();
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [granting, setGranting] = useState(false);
  const [revoking, setRevoking] = useState<BuyerView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The dialog keeps the buyer's email while it closes.
  const revoked = useLastPresent(revoking);
  const shown = matchingBuyers(buyers, query);
  const now = useNow(serverNow);

  async function resend(buyer: BuyerView) {
    const result = await resendAccessAction(productId, buyer.userId).catch(() => null);
    if (result?.ok) {
      setProblem(null);
      snackbar.show(t('resent', { email: buyer.email }));
      return;
    }
    setProblem(t(`notices.${result?.notice ?? 'unexpected'}`));
  }

  async function revoke() {
    if (!revoking) return;
    const result = await revokeAccessAction(productId, revoking.userId).catch(() => null);
    if (!result?.ok) {
      setProblem(t(`notices.${result?.notice ?? 'unexpected'}`));
      throw new Error('refused');
    }
    setProblem(null);
    snackbar.show(t('revoked', { email: revoking.email }));
  }

  const day = (iso: string) =>
    format.dateTime(new Date(iso), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone });
  const ended = (buyer: BuyerView) =>
    buyer.accessUntil !== null && Date.parse(buyer.accessUntil) <= now;

  const grantButton = (
    <Button onClick={() => setGranting(true)}>
      <UserPlus aria-hidden="true" />
      {t('grant')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-text-secondary tabular-nums">
          {t('count', { count: buyers.length })}
        </span>
        <div className="flex flex-wrap gap-2">
          {buyers.length > 0 ? (
            <Button variant="outline" asChild>
              <a href={`${PRODUCTS_PATH}/${productId}/buyers/csv`} download>
                <Download aria-hidden="true" />
                {t('export')}
              </a>
            </Button>
          ) : null}
          {grantButton}
        </div>
      </div>
      {problem ? <Alert tone="error">{problem}</Alert> : null}
      {buyers.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title={t('empty.title')}
          description={t('empty.description')}
          action={grantButton}
        />
      ) : (
        <>
          <div role="search" className="relative max-w-md">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <label htmlFor={searchId} className="sr-only">
              {t('search')}
            </label>
            <Input
              id={searchId}
              type="search"
              placeholder={t('search')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-9"
            />
          </div>
          <p role="status" className="sr-only">
            {t('shown', { count: shown.length })}
          </p>
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong p-8 text-center">
              <strong>{t('noResults', { query: query.trim() })}</strong>
              <Button variant="outline" size="sm" onClick={() => setQuery('')}>
                {t('clearSearch')}
              </Button>
            </div>
          ) : (
            <ul
              aria-label={t('title')}
              className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface"
            >
              {shown.map((buyer) => (
                <li
                  key={buyer.accessId}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4"
                >
                  <div className="flex min-w-48 flex-1 flex-col">
                    <span className="font-medium">{buyer.name || buyer.email}</span>
                    {buyer.name ? (
                      <span className="text-sm text-text-secondary">{buyer.email}</span>
                    ) : null}
                  </div>
                  <span className="flex flex-wrap gap-1">
                    <Badge variant={SOURCE_BADGES[buyer.source]}>
                      {t(`sources.${buyer.source}`)}
                    </Badge>
                    {ended(buyer) ? <Badge variant="neutral">{t('ended')}</Badge> : null}
                  </span>
                  <span className="w-28 text-sm text-text-secondary tabular-nums">
                    {t('since', { date: day(buyer.grantedAt) })}
                  </span>
                  <span className="w-24 text-right text-sm tabular-nums">
                    {buyer.payment ? (
                      formatMoney(buyer.payment.amount, buyer.payment.currency, locale)
                    ) : (
                      <>
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">{t('noPayment')}</span>
                      </>
                    )}
                  </span>
                  <Menu
                    label={t('actions', { name: buyer.name || buyer.email })}
                    items={[
                      {
                        label: t('resend'),
                        disabled: ended(buyer),
                        onSelect: () => void resend(buyer),
                      },
                      {
                        label: t('revoke'),
                        tone: 'danger',
                        disabled: !canRevoke(buyer.source) || ended(buyer),
                        onSelect: () => setRevoking(buyer),
                      },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-text-secondary">{t('purchaseHint')}</p>
        </>
      )}
      <GrantDialog
        productId={productId}
        open={granting}
        onOpenChange={setGranting}
        onGranted={(email) => snackbar.show(t('granted', { email }))}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={t('revokeTitle', { email: revoked?.email ?? '' })}
        description={t(bundle ? 'revokeDescriptionBundle' : 'revokeDescription')}
        confirmLabel={t('revoke')}
        cancelLabel={t('cancel')}
        closeLabel={t('close')}
        tone="danger"
        onConfirm={revoke}
      />
    </div>
  );
}

function GrantDialog({
  productId,
  open,
  onOpenChange,
  onGranted,
}: {
  productId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGranted: (email: string) => void;
}) {
  const t = useTranslations('web.buyers');
  const emailId = useId();
  const notifyId = useId();
  const [email, setEmail] = useState('');
  const [notify, setNotify] = useState(true);
  const [error, setError] = useState<GrantError | undefined>();
  const [notice, setNotice] = useState<BuyerNotice | undefined>();
  const [pending, setPending] = useState(false);

  function change(next: boolean) {
    if (!next) {
      setEmail('');
      setNotify(true);
      setError(undefined);
      setNotice(undefined);
    }
    onOpenChange(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const found = grantErrors({ email }).email;
    setError(found);
    setNotice(undefined);
    if (found) return;
    setPending(true);
    const result = await grantAccessAction(productId, { email, notify }).catch(() => null);
    setPending(false);
    if (result?.ok) {
      onGranted(email.trim());
      change(false);
      return;
    }
    if (result?.field) setError(result.field);
    else setNotice(result?.notice ?? 'unexpected');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={change}
      title={t('grantTitle')}
      description={t('grantDescription')}
      closeLabel={t('close')}
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
        <FormField
          id={emailId}
          label={t('email')}
          {...(error ? { error: t(`errors.${error}`) } : {})}
        >
          {(field) => (
            <Input
              {...field}
              type="email"
              autoComplete="off"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setError(undefined);
              }}
            />
          )}
        </FormField>
        <div className="flex items-start gap-3">
          <Checkbox
            id={notifyId}
            className="mt-0.5"
            checked={notify}
            onCheckedChange={(checked) => setNotify(checked === true)}
          />
          <label htmlFor={notifyId} className="text-sm">
            {t('notify')}
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => change(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" aria-disabled={pending || undefined}>
            {t('grantSubmit')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
