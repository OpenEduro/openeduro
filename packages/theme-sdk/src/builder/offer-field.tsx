'use client';

import { Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useId } from 'react';

/** The platform's courses and products an offer may show, for the editor of a page (ADR 0043). */
export interface PageOffers {
  items: readonly { value: string; label: string }[];
  /** An item was chosen: its view is read, so the preview can show it. */
  onChoose: (item: string) => void;
}

export const PageOffersContext = createContext<PageOffers | null>(null);

/** Which course or product the block sells: the page's own, or another (a second variant). */
export function OfferItemField({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('web.builder.offer');
  const id = useId();
  const offers = useContext(PageOffersContext);
  const items = offers?.items ?? [];
  const chosen = typeof value === 'string' ? value : '';
  const known = chosen === '' || items.some((item) => item.value === chosen);
  return (
    <div data-oe-field className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text-primary">
        {t('item')}
      </label>
      <Select
        id={id}
        value={chosen}
        className="h-9"
        onChange={(event) => {
          offers?.onChoose(event.target.value);
          onChange(event.target.value);
        }}
      >
        <option value="">{t('own')}</option>
        {known ? null : <option value={chosen}>{t('gone')}</option>}
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
