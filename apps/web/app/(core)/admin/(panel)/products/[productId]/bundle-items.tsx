'use client';

import type { BundleItem } from '@openeduro/products';
import { BUNDLE_ITEM_KINDS, BUNDLE_ITEMS_MAX, BUNDLE_ITEMS_MIN } from '@openeduro/products/rules';
import { Checkbox } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { toggledItem } from '../../../../../../lib/product-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import type { BundleCandidate } from './editor-types';

const same = (a: BundleItem, b: BundleItem) => a.kind === b.kind && a.refId === b.refId;

/**
 * Mockup `ProductEditor`, tab "Zawartość" of a bundle: the platform's courses and file products to choose, 2–20 of
 * them. A chosen item that is gone from the platform stays listed until it is unchosen.
 */
export function BundleItemsField({
  id,
  candidates,
  items,
  error,
  onChange,
}: {
  id: string;
  candidates: readonly BundleCandidate[];
  items: readonly BundleItem[];
  error: string | undefined;
  onChange: (items: BundleItem[]) => void;
}) {
  const t = useTranslations('web.products.editor.items');
  const gone = items
    .filter((item) => !candidates.some((candidate) => same(candidate, item)))
    .map((item) => ({ ...item, title: t('missing') }));
  const all = [...candidates, ...gone];
  return (
    <fieldset
      aria-describedby={[`${id}-hint`, error ? `${id}-error` : ''].filter(Boolean).join(' ')}
      className="flex flex-col gap-4"
    >
      <legend className="mb-1 text-sm font-medium text-text-primary">
        <RequiredLabel>{t('legend', { min: BUNDLE_ITEMS_MIN })}</RequiredLabel>
      </legend>
      <p id={`${id}-hint`} className="text-sm text-text-secondary">
        {t('hint', { min: BUNDLE_ITEMS_MIN, max: BUNDLE_ITEMS_MAX })}
      </p>
      {all.length === 0 ? <p className="text-sm text-text-secondary">{t('empty')}</p> : null}
      {BUNDLE_ITEM_KINDS.map((kind) => {
        const options = all.filter((option) => option.kind === kind);
        if (options.length === 0) return null;
        return (
          <div
            key={kind}
            role="group"
            aria-labelledby={`${id}-${kind}`}
            className="flex flex-col gap-2"
          >
            <p id={`${id}-${kind}`} className="text-sm font-semibold text-text-primary">
              {t(`groups.${kind}`)}
            </p>
            <ul className="flex flex-col gap-2">
              {options.map((option) => {
                const checkboxId = `${id}-${option.kind}-${option.refId}`;
                return (
                  <li key={checkboxId} className="flex items-center gap-3">
                    <Checkbox
                      id={checkboxId}
                      checked={items.some((item) => same(item, option))}
                      onCheckedChange={(state) =>
                        onChange(toggledItem(items, option, state === true))
                      }
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? `${id}-error` : undefined}
                    />
                    <label htmlFor={checkboxId} className="text-sm">
                      {option.title}
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
