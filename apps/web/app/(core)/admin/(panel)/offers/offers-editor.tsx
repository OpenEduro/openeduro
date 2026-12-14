'use client';

import type { CatalogKind } from '@openeduro/app';
import { Alert, Button, FormField, Input, Select, useFocusFirstInvalid } from '@openeduro/ui';
import { Plus, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  OFFERS_MAX,
  offerErrors,
  offerKey,
  offerRows,
  type OfferCandidate,
  type OfferField,
  type OfferRowErrors,
  type OfferRowValues,
} from '../../../../../lib/offer-forms';
import { formatMoney } from '../../../../../lib/price-forms';
import { saveOffersAction } from './actions';

/** A saved offer as the editor reads it; `title` is null when its item is gone. */
export interface SavedOffer {
  kind: CatalogKind;
  id: string;
  title: string | null;
  amount: number;
  description: string | null;
  forSale: boolean;
}

export interface OfferEditorData {
  main: { kind: CatalogKind; id: string };
  offers: SavedOffer[];
  candidates: OfferCandidate[];
}

const EMPTY_ROW: OfferRowValues = { item: '', amount: '', description: '' };

/**
 * "Oferty w koszyku" (PLAN 3, ADR 0034 D5) of a course's settings and a product's editor: up to two other items the
 * cart offers at a lower price ("Dodaj do koszyka teraz"). Saved on its own, with its errors under each field.
 */
export function OffersEditor({ data }: { data: OfferEditorData }) {
  const t = useTranslations('web.offers');
  const locale = useLocale();
  const ids = useId();
  const [rows, setRows] = useState<OfferRowValues[]>(() => offerRows(data.offers));
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<'invalid-offer' | 'unexpected'>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: OfferRowErrors[] = submitted
    ? offerErrors(rows, data.candidates)
    : rows.map(() => ({}));
  const tErrors = useTranslations('web.offers.errors');
  const tCoupons = useTranslations('coupons.errors');
  const errorText = (index: number, field: OfferField) => {
    const error = errors[index]?.[field];
    return error ? tErrors(error.key, error.values) : undefined;
  };

  // Saved offers whose item is no longer offered stay choosable until they are changed.
  const options = [
    ...data.candidates.map((candidate) => ({
      key: offerKey(candidate.kind, candidate.id),
      label: t('option', {
        title: candidate.title,
        price: formatMoney(candidate.price, candidate.currency, locale),
      }),
    })),
    ...data.offers
      .filter(
        (offer) =>
          !data.candidates.some(
            (candidate) => candidate.kind === offer.kind && candidate.id === offer.id,
          ),
      )
      .map((offer) => ({
        key: offerKey(offer.kind, offer.id),
        label: t('notForSale', { title: offer.title ?? t('missing') }),
      })),
  ];

  function change(index: number, next: Partial<OfferRowValues>) {
    setRows((current) => current.map((row, at) => (at === index ? { ...row, ...next } : row)));
    setSaved(false);
    setNotice(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setSaved(false);
    setNotice(undefined);
    if (offerErrors(rows, data.candidates).some((row) => Object.keys(row).length > 0)) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveOffersAction(data.main, rows).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSaved(true);
      setSubmitted(false);
      return;
    }
    setNotice(result?.notice ?? 'unexpected');
  }

  return (
    <section
      aria-labelledby={`${ids}-title`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2
          ref={heading}
          id={`${ids}-title`}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          {t('title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('description', { max: OFFERS_MAX })}</p>
      </div>
      <form
        ref={formRef}
        noValidate
        onSubmit={save}
        aria-busy={pending || undefined}
        className="flex flex-col gap-4"
      >
        {notice ? (
          <Alert tone="error">
            {notice === 'invalid-offer' ? tCoupons('invalid-offer') : t('unexpected')}
          </Alert>
        ) : null}
        {rows.length === 0 ? <p className="text-sm text-text-secondary">{t('empty')}</p> : null}
        {rows.map((row, index) => (
          <fieldset key={index} className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <legend className="px-1 text-sm font-semibold">
              {t('offer', { number: index + 1 })}
            </legend>
            <FormField
              id={`${ids}-${index}-item`}
              label={t('fields.item')}
              error={errorText(index, 'item')}
            >
              {(props) => (
                <Select
                  {...props}
                  value={row.item}
                  onChange={(event) => change(index, { item: event.target.value })}
                >
                  <option value="">{t('fields.itemPlaceholder')}</option>
                  {options.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField
              id={`${ids}-${index}-amount`}
              label={t('fields.amount')}
              hint={errorText(index, 'amount') ? undefined : t('fields.amountHint')}
              error={errorText(index, 'amount')}
            >
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  autoComplete="off"
                  className="sm:max-w-48"
                  value={row.amount}
                  onChange={(event) => change(index, { amount: event.target.value })}
                />
              )}
            </FormField>
            <FormField
              id={`${ids}-${index}-description`}
              label={t('fields.description')}
              hint={errorText(index, 'description') ? undefined : t('fields.descriptionHint')}
              error={errorText(index, 'description')}
            >
              {(props) => (
                <Input
                  {...props}
                  autoComplete="off"
                  value={row.description}
                  onChange={(event) => change(index, { description: event.target.value })}
                />
              )}
            </FormField>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              aria-label={t('removeLabel', { number: index + 1 })}
              onClick={() => {
                setRows((current) => current.filter((_, at) => at !== index));
                setSaved(false);
                // The row goes with its button: the focus stays in the section.
                heading.current?.focus();
              }}
            >
              <Trash2 aria-hidden="true" />
              {t('remove')}
            </Button>
          </fieldset>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          {rows.length < OFFERS_MAX ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRows((current) => [...current, EMPTY_ROW]);
                setSaved(false);
              }}
            >
              <Plus aria-hidden="true" />
              {t('add')}
            </Button>
          ) : null}
          <Button type="submit" aria-disabled={pending || undefined}>
            {t('save')}
          </Button>
          <span role="status" className="text-sm text-success-foreground">
            {saved ? t('saved') : null}
          </span>
        </div>
      </form>
    </section>
  );
}
