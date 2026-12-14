'use client';

import { Button, Input } from '@openeduro/ui';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { CartCouponError, CartOfferView } from './actions';

/**
 * "Kod rabatowy" of mockup Checkout (ADR 0034): a code and "Zastosuj"; an applied code shows with "Usuń". A refusal
 * is the coupons module's own text, under the field. Its own small form: Enter applies the code, never "Dalej".
 */
export function CouponField({
  applied,
  error,
  busy,
  inputRef,
  focusRequest,
  onApply,
  onRemove,
}: {
  applied: string | null;
  /** The refusal and the code it was for. */
  error: { code: CartCouponError; typed: string } | null;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Raised when the code changed: the field (or "Usuń" of an applied code) takes the focus. */
  focusRequest: number;
  onApply: (code: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('web.checkout.coupon');
  const tCoupons = useTranslations('coupons');
  const id = useId();
  const [typed, setTyped] = useState('');
  const removeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusRequest === 0) return;
    (removeButton.current ?? inputRef.current)?.focus();
  }, [focusRequest, inputRef]);
  const message = error
    ? error.code === 'tooMany' || error.code === 'notUsable'
      ? t(error.code)
      : tCoupons(`errors.${error.code}`, { code: error.typed })
    : undefined;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || typed.trim() === '') return;
    onApply(typed.trim().toUpperCase());
  }

  if (applied) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p role="status" className="flex items-center gap-1.5 text-success-foreground">
          <Check aria-hidden="true" className="size-4" />
          {t('applied', { code: applied })}
        </p>
        <Button
          ref={removeButton}
          variant="ghost"
          size="sm"
          aria-label={t('removeCode', { code: applied })}
          disabled={busy}
          onClick={() => {
            setTyped('');
            onRemove();
          }}
        >
          {t('remove')}
        </Button>
      </div>
    );
  }
  return (
    <form noValidate onSubmit={apply} className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {t('label')}
      </label>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={id}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="characters"
          className="font-mono uppercase"
          value={typed}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
          onChange={(event) => setTyped(event.target.value)}
        />
        <Button type="submit" variant="outline" aria-disabled={busy || undefined}>
          {t('apply')}
        </Button>
      </div>
      {message ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger-foreground">
          {message}
        </p>
      ) : null}
    </form>
  );
}

/** "Dodaj do koszyka teraz" under the summary (ADR 0034 D5): at most two offers, prices from the server. */
export function CartOffers({
  offers,
  busy,
  money,
  onToggle,
}: {
  offers: readonly CartOfferView[];
  busy: boolean;
  money: (minor: number) => string;
  onToggle: (offer: CartOfferView) => void;
}) {
  const t = useTranslations('web.checkout.offers');
  const id = useId();
  if (offers.length === 0) return null;
  return (
    <section
      aria-labelledby={`${id}-offers`}
      className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <div>
        <h2 id={`${id}-offers`} className="text-base font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('hint')}</p>
      </div>
      <ul className="flex flex-col gap-3">
        {offers.map((offer) => (
          <li
            key={`${offer.kind}:${offer.id}`}
            className="flex items-start justify-between gap-3 rounded-lg border border-border p-3"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-medium">{offer.title}</span>
              {offer.description ? (
                <span className="text-sm text-text-secondary">{offer.description}</span>
              ) : null}
              <span className="text-sm">
                <span className="font-semibold">{money(offer.amount)}</span>{' '}
                <s className="text-text-secondary">
                  <span className="sr-only">{t('before')}</span>
                  {money(offer.price)}
                </s>
              </span>
            </span>
            <Button
              variant={offer.taken ? 'primary' : 'outline'}
              size="sm"
              aria-label={
                offer.taken
                  ? t('takenLabel', { title: offer.title })
                  : t('addLabel', { title: offer.title })
              }
              aria-disabled={busy || undefined}
              onClick={() => {
                if (!busy) onToggle(offer);
              }}
            >
              {offer.taken ? (
                <>
                  <Check aria-hidden="true" />
                  {t('taken')}
                </>
              ) : (
                t('add')
              )}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
