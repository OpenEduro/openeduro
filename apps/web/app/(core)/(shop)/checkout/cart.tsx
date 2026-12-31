'use client';

import { installmentAmounts } from '@openeduro/payments/rules';
import { Alert, Button, Link } from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  addToCart,
  parseAdd,
  parseCoupon,
  readCart,
  readWaitingCode,
  removeFromCart,
  writeCart,
  writeWaitingCode,
  type CartRef,
} from '../../../../lib/cart';
import type { CouponRefusal } from '../../../../lib/checkout-forms';
import { formatMoney } from '../../../../lib/price-forms';
import { STORE_PATH } from '../../../../lib/store-seo';
import {
  quoteCartAction,
  resolveCartAddAction,
  type CartCouponError,
  type CartOfferView,
  type CartQuote,
} from './actions';
import { CartOffers, CouponField } from './cart-parts';
import { CheckoutForm } from './checkout-form';
import { FreeClaimForm } from './free-claim-form';

type CartNotice = 'removed' | 'currency' | 'notFound' | 'unexpected';

/** What the server prices: the browser's cart, the offers the buyer added and the code applied. */
interface CartState {
  refs: CartRef[];
  offers: CartRef[];
  code: string | null;
}

const sameRef = (a: CartRef, b: CartRef) => a.kind === b.kind && a.id === b.id;
/** What `quoteCartAction` is asked for the cart; an empty one has nothing to try the code on. */
const requestOf = ({ refs, offers, code }: CartState) => ({
  refs,
  offers,
  couponCode: refs.length > 0 ? code : null,
});
const without = (refs: readonly CartRef[], gone: readonly CartRef[]) =>
  refs.filter((ref) => !gone.some((item) => sameRef(item, ref)));

/**
 * The cart of mockup Checkout (PLAN 3, ADR 0032, 0034): the browser keeps the items' kinds and ids; the server prices
 * them each time, with the offers the buyer added ("Dodaj do koszyka teraz") and the code of "Kod rabatowy". A "Kup"
 * link adds an item by its address (`?add=<kind>:<address>`); items no longer for sale and items in another currency
 * are left out with a message. `?coupon=<code>` (a student's own code, ADR 0053) applies a code, which waits in the
 * browser while there is nothing to pay.
 */
export function CartCheckout({
  add,
  coupon,
  ready,
  platformName,
}: {
  add: string | null;
  coupon: string | null;
  /** The platform takes payments now. */
  ready: boolean;
  platformName: string;
}) {
  const t = useTranslations('web.checkout');
  const locale = useLocale();
  const [state, setState] = useState<CartState | null>(null);
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [notices, setNotices] = useState<CartNotice[]>([]);
  const [couponError, setCouponError] = useState<{
    code: CartCouponError;
    typed: string;
  } | null>(null);
  // A change waits for the one before it; none while the payment for the cart is open.
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const couponInput = useRef<HTMLInputElement>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  // The latest cart and lock, for changes asked from callbacks of an older render (the form's answers).
  const latest = useRef<{ state: CartState | null; busy: boolean }>({ state: null, busy: false });
  latest.current = { state, busy };
  // Raised after the coupon changed: the coupon field (its input, or "Usuń" of an applied code) takes the focus.
  const [couponFocus, setCouponFocus] = useState(0);

  /**
   * Prices `next` and shows it; a code the server refuses is dropped and its refusal shown at its field. With nothing
   * to pay the code waits, here and in the browser, for the first item with a price.
   */
  async function show(next: CartState, found: CartNotice[]) {
    let quoted = await quoteCartAction(requestOf(next)).catch(() => null);
    if (!quoted) {
      setNotices([...found, 'unexpected']);
      // The cart stays as it was shown; only a first load has nothing to keep.
      setState((current) => current ?? next);
      return;
    }
    // One currency per cart: lines in another one than the first line's leave it (e.g. kept from another tab).
    const currency = quoted.lines[0]?.currency;
    const otherCurrency = quoted.lines
      .filter((line) => line.currency !== currency && !line.offer)
      .map(({ kind, id }) => ({ kind, id }));
    let kept: CartState = {
      refs: without(next.refs, [...quoted.unavailable, ...otherCurrency]),
      offers: without(next.offers, quoted.unavailable),
      code: next.code,
    };
    if (otherCurrency.length > 0 || kept.offers.length !== next.offers.length) {
      quoted = (await quoteCartAction(requestOf(kept)).catch(() => null)) ?? quoted;
    }
    const refused = quoted.couponError;
    const waits = quoted.subtotal === 0;
    // A code not tried (too many tries) stays in the browser for the next visit.
    if (next.code && refused !== 'tooMany') {
      writeWaitingCode(window.localStorage, waits ? next.code : null);
    }
    if (next.code && !waits && (refused || !quoted.coupon)) {
      setCouponError(refused ? { code: refused, typed: next.code } : null);
      kept = { ...kept, code: null };
    } else setCouponError(null);
    writeCart(window.localStorage, kept.refs);
    setState(kept);
    setQuote(quoted);
    setNotices([
      ...found,
      ...(quoted.unavailable.length > 0 ? (['removed'] as const) : []),
      ...(otherCurrency.length > 0 && !found.includes('currency') ? (['currency'] as const) : []),
    ]);
  }

  useEffect(() => {
    let cancelled = false;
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
          const quoted = await quoteCartAction({ refs: next }).catch(() => null);
          if (quoted && new Set(quoted.lines.map((line) => line.currency)).size > 1) {
            found.push('currency');
          } else refs = next;
        }
        if (cancelled) return;
      }
      const code = parseCoupon(coupon) ?? readWaitingCode(window.localStorage);
      if (add !== null || coupon !== null) window.history.replaceState(null, '', '/checkout');
      // Kept until a quote has answered for it: a failed one loses nothing.
      if (code) writeWaitingCode(window.localStorage, code);
      await show({ refs, offers: [], code }, found);
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per address: `show` only reads state it sets itself.
  }, [add, coupon]);

  /** Prices the latest cart changed by `next`, one change at a time; `unlocked` while the start answers. */
  async function change(
    next: (current: CartState) => CartState,
    { unlocked = false }: { unlocked?: boolean } = {},
  ): Promise<boolean> {
    const current = latest.current;
    if (!current.state || current.busy || (paying && !unlocked)) return false;
    setBusy(true);
    try {
      await show(next(current.state), []);
    } finally {
      setBusy(false);
    }
    return true;
  }

  /** A code applied or removed: the coupon field keeps the focus. */
  async function changeCoupon(code: string | null) {
    if (await change((current) => ({ ...current, code }))) setCouponFocus((count) => count + 1);
  }

  /** The start refused the coupon for this buyer: its refusal at the field, the cart priced without it. */
  async function couponRefused(code: CouponRefusal) {
    const typed = latest.current.state?.code ?? '';
    await change((current) => ({ ...current, code: null }), { unlocked: true });
    setCouponError({ code, typed });
    setCouponFocus((count) => count + 1);
  }

  const alerts = notices.map((notice) => (
    <Alert key={notice} tone={notice === 'unexpected' ? 'error' : 'info'}>
      {t(`cart.notices.${notice}`)}
    </Alert>
  ));

  if (
    state === null ||
    (state.refs.length > 0 && quote === null && !notices.includes('unexpected'))
  ) {
    return <p role="status">{t('cart.loading')}</p>;
  }
  if (!quote || quote.lines.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {alerts}
        <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-6">
          <h2 className="text-lg font-semibold">{t('cart.empty')}</h2>
          <p className="text-text-secondary">{t('cart.emptyHint')}</p>
          {state.code ? <p>{t('cart.codeWaits', { code: state.code })}</p> : null}
          <Button asChild variant="outline" className="self-start">
            <Link href={STORE_PATH}>{t('cart.browse')}</Link>
          </Button>
        </section>
      </div>
    );
  }

  const currency = quote.lines[0]?.currency ?? 'PLN';
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const count = quote.installments;
  const [first = 0, rest = 0] = count ? installmentAmounts(quote.total, count) : [];
  const installments = count ? { count, first: money(first), rest: money(rest) } : null;
  const locked = busy || paying;

  return (
    <div className="flex flex-col gap-4">
      {alerts}
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        {quote.subtotal === 0 ? (
          <FreeClaimForm cart={state.refs} />
        ) : ready ? (
          <CheckoutForm
            cart={state}
            installments={installments}
            total={money(quote.total)}
            quotedTotal={quote.total}
            onPayingChange={setPaying}
            onCouponRefused={(code) => void couponRefused(code)}
            onChanged={() => void change((current) => current, { unlocked: true })}
            cartBusy={busy}
          />
        ) : (
          <Alert tone="info">{t('notReady')}</Alert>
        )}
        <div className="order-first flex flex-col gap-4 lg:order-none">
          <section
            aria-labelledby="checkout-summary"
            // Below lg the summary comes first: what is bought and its price, before the form.
            className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6"
          >
            <h2
              ref={summaryHeading}
              id="checkout-summary"
              tabIndex={-1}
              className="text-lg font-semibold outline-none"
            >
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
                      {line.offer ? t('cart.offer') : t(`cart.kinds.${line.kind}`)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="text-sm">{money(line.amount)}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('cart.removeItem', { title: line.title })}
                      disabled={locked}
                      onClick={() => {
                        const ref = { kind: line.kind, id: line.id };
                        // The row goes with its button: the focus stays in the summary.
                        summaryHeading.current?.focus();
                        void change((current) =>
                          line.offer
                            ? { ...current, offers: without(current.offers, [ref]) }
                            : { ...current, refs: removeFromCart(current.refs, ref) },
                        );
                      }}
                    >
                      {t('cart.remove')}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            {quote.subtotal > 0 ? (
              <CouponField
                applied={quote.coupon?.code ?? null}
                error={couponError}
                busy={locked}
                inputRef={couponInput}
                focusRequest={couponFocus}
                onApply={(code) => void changeCoupon(code)}
                onRemove={() => void changeCoupon(null)}
              />
            ) : state.code ? (
              <p className="text-sm">{t('cart.codeWaits', { code: state.code })}</p>
            ) : null}
            <dl className="flex flex-col gap-2 border-t border-border pt-4">
              {quote.coupon ? (
                <div className="flex justify-between gap-4 text-sm text-success-foreground">
                  <dt>{t('discount', { code: quote.coupon.code })}</dt>
                  <dd>−{money(quote.discount)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-4 text-base font-semibold">
                <dt>{t('total')}</dt>
                <dd>{money(quote.total)}</dd>
              </div>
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
          <CartOffers
            offers={quote.offers}
            busy={locked}
            money={money}
            onToggle={(offer: CartOfferView) => {
              const ref = { kind: offer.kind, id: offer.id };
              void change((current) => ({
                ...current,
                offers: offer.taken
                  ? without(current.offers, [ref])
                  : [...without(current.offers, [ref]), ref],
              }));
            }}
          />
        </div>
      </div>
    </div>
  );
}
