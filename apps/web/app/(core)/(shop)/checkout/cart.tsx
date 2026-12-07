'use client';

import { installmentAmounts } from '@openeduro/payments/rules';
import { Alert, Button } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  addToCart,
  parseAdd,
  readCart,
  removeFromCart,
  writeCart,
  type CartRef,
} from '../../../../lib/cart';
import { formatMoney } from '../../../../lib/price-forms';
import { quoteCartAction, resolveCartAddAction, type CartQuote } from './actions';
import { CheckoutForm } from './checkout-form';
import { FreeClaimForm } from './free-claim-form';

type CartNotice = 'removed' | 'currency' | 'notFound' | 'unexpected';

const sameRef = (a: CartRef, b: CartRef) => a.kind === b.kind && a.id === b.id;
const currenciesOf = (quote: CartQuote) => new Set(quote.lines.map((line) => line.currency));

/** The fewest installments every line allows, or null when one has none (ADR 0032). */
const cartInstallments = (quote: CartQuote) => {
  // Free items ride along at 0: only the paid ones decide.
  const paid = quote.lines.filter((line) => line.amount > 0);
  return paid.length > 0 && paid.every((line) => line.installments !== null)
    ? Math.min(...paid.map((line) => line.installments ?? 0))
    : null;
};

/**
 * The cart of mockup Checkout (PLAN 3, ADR 0032): the browser keeps the items' kinds and ids; the server prices them
 * each time. A "Kup" link adds an item by its address (`?add=<kind>:<address>`); items no longer for sale and items in
 * another currency are left out with a message.
 */
export function CartCheckout({
  add,
  ready,
  platformName,
}: {
  add: string | null;
  /** The platform takes payments now. */
  ready: boolean;
  platformName: string;
}) {
  const t = useTranslations('web.checkout');
  const locale = useLocale();
  const [cart, setCart] = useState<CartRef[] | null>(null);
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [notices, setNotices] = useState<CartNotice[]>([]);
  // A removal waits for the one before it; none while the payment for the cart is open.
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);

  async function show(refs: CartRef[], found: CartNotice[]) {
    const quoted = await quoteCartAction(refs).catch(() => null);
    if (!quoted) {
      setNotices([...found, 'unexpected']);
      setCart(refs);
      return;
    }
    // One currency per cart: lines in another one than the first line's leave it (e.g. kept from another tab).
    const currency = quoted.lines[0]?.currency;
    const otherCurrency = quoted.lines.filter((line) => line.currency !== currency);
    const lines = quoted.lines.filter((line) => line.currency === currency);
    const gone = [...quoted.unavailable, ...otherCurrency.map(({ kind, id }) => ({ kind, id }))];
    const kept = refs.filter((ref) => !gone.some((item) => sameRef(item, ref)));
    writeCart(window.localStorage, kept);
    setCart(kept);
    setQuote({ lines, unavailable: quoted.unavailable });
    setNotices([
      ...found,
      ...(quoted.unavailable.length > 0 ? (['removed'] as const) : []),
      ...(otherCurrency.length > 0 && !found.includes('currency') ? (['currency'] as const) : []),
    ]);
  }

  useEffect(() => {
    void (async () => {
      let refs = readCart(window.localStorage);
      const found: CartNotice[] = [];
      const wanted = parseAdd(add);
      if (add !== null) {
        const ref = wanted
          ? await resolveCartAddAction(wanted.kind, wanted.address).catch(() => null)
          : null;
        if (!ref) found.push('notFound');
        else {
          const next = addToCart(refs, ref);
          // One currency per cart: an item in another one stays out.
          const quoted = await quoteCartAction(next).catch(() => null);
          if (quoted && currenciesOf(quoted).size > 1) found.push('currency');
          else refs = next;
        }
        window.history.replaceState(null, '', '/checkout');
      }
      await show(refs, found);
    })();
    // Runs once per address: `show` only reads state it sets itself.
  }, [add]);

  async function remove(ref: CartRef) {
    if (!cart || busy || paying) return;
    setBusy(true);
    await show(removeFromCart(cart, ref), []);
    setBusy(false);
  }

  const alerts = notices.map((notice) => (
    <Alert key={notice} tone={notice === 'unexpected' ? 'error' : 'info'}>
      {t(`cart.notices.${notice}`)}
    </Alert>
  ));

  if (cart === null || (cart.length > 0 && quote === null && !notices.includes('unexpected'))) {
    return <p role="status">{t('cart.loading')}</p>;
  }
  if (!quote || quote.lines.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {alerts}
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-6">
          <h2 className="text-lg font-semibold">{t('cart.empty')}</h2>
          <p className="text-text-secondary">{t('cart.emptyHint')}</p>
        </section>
      </div>
    );
  }

  const [currency = 'PLN'] = [...currenciesOf(quote)];
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const total = quote.lines.reduce((sum, line) => sum + line.amount, 0);
  const count = cartInstallments(quote);
  const [first = 0, rest = 0] = count ? installmentAmounts(total, count) : [];
  const installments = count ? { count, first: money(first), rest: money(rest) } : null;

  return (
    <div className="flex flex-col gap-4">
      {alerts}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        {total === 0 ? (
          <FreeClaimForm cart={cart} />
        ) : ready ? (
          <CheckoutForm
            cart={cart}
            installments={installments}
            total={money(total)}
            quotedTotal={total}
            onPayingChange={setPaying}
          />
        ) : (
          <Alert tone="info">{t('notReady')}</Alert>
        )}
        <section
          aria-labelledby="checkout-summary"
          // Below lg the summary comes first: what is bought and its price, before the form.
          className="order-first flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6 lg:order-none"
        >
          <h2 id="checkout-summary" className="text-lg font-semibold">
            {t('summary')}
          </h2>
          <ul className="flex flex-col gap-3">
            {quote.lines.map((line) => (
              <li
                key={`${line.kind}:${line.id}`}
                className="flex items-start justify-between gap-3"
              >
                <span className="flex flex-col">
                  <span className="font-medium">{line.title}</span>
                  <span className="text-sm text-text-secondary">
                    {t(`cart.kinds.${line.kind}`)}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className="text-sm">{money(line.amount)}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('cart.removeItem', { title: line.title })}
                    disabled={busy || paying}
                    onClick={() => void remove({ kind: line.kind, id: line.id })}
                  >
                    {t('cart.remove')}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
          <dl className="flex justify-between gap-4 border-t border-border pt-4 text-base font-semibold">
            <dt>{t('total')}</dt>
            <dd>{money(total)}</dd>
          </dl>
          {installments ? (
            <p className="text-sm text-text-secondary">
              {t('installmentsSummary', {
                count: installments.count,
                first: installments.first,
                rest: installments.rest,
              })}
            </p>
          ) : null}
          <p className="text-sm text-text-secondary">{t('seller', { platform: platformName })}</p>
        </section>
      </div>
    </div>
  );
}
