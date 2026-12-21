'use client';

import { Button, Checkbox, Select, Sheet } from '@openeduro/ui';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  PRODUCT_LIST_PRICES,
  PRODUCT_LIST_STATUSES,
  activeFilterCount,
  type ProductListState,
} from '../../../../../../lib/product-list';

type FilterChange = Partial<Pick<ProductListState, 'status' | 'price' | 'onSale' | 'archived'>>;

const NO_FILTERS: FilterChange = { status: null, price: null, onSale: false, archived: false };

/** The filters themselves (ADR 0035); in a row on wide screens, stacked in the sheet on phones. */
function FilterFields({
  state,
  onChange,
  stacked,
}: {
  state: ProductListState;
  onChange: (change: FilterChange) => void;
  stacked: boolean;
}) {
  const t = useTranslations('web.products.list');
  const id = useId();
  const field = stacked ? 'flex flex-col gap-1.5' : 'flex items-center gap-2';
  const check = 'flex items-center gap-2 text-sm';
  return (
    <>
      <div className={field}>
        <label htmlFor={`${id}-status`} className="text-sm font-medium">
          {t('filters.status')}
        </label>
        <Select
          id={`${id}-status`}
          value={state.status ?? ''}
          onChange={(event) =>
            onChange({
              status: PRODUCT_LIST_STATUSES.find((status) => status === event.target.value) ?? null,
            })
          }
          className={stacked ? undefined : 'w-auto'}
        >
          <option value="">{t('filters.any')}</option>
          {PRODUCT_LIST_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`statuses.${status}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className={field}>
        <label htmlFor={`${id}-price`} className="text-sm font-medium">
          {t('filters.price')}
        </label>
        <Select
          id={`${id}-price`}
          value={state.price ?? ''}
          onChange={(event) =>
            onChange({
              price: PRODUCT_LIST_PRICES.find((price) => price === event.target.value) ?? null,
            })
          }
          className={stacked ? undefined : 'w-auto'}
        >
          <option value="">{t('filters.any')}</option>
          {PRODUCT_LIST_PRICES.map((price) => (
            <option key={price} value={price}>
              {t(`prices.${price}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className={check}>
        <Checkbox
          id={`${id}-sale`}
          checked={state.onSale}
          onCheckedChange={(checked) => onChange({ onSale: checked === true })}
        />
        <label htmlFor={`${id}-sale`}>{t('filters.onSale')}</label>
      </div>
      <div className={check}>
        <Checkbox
          id={`${id}-archived`}
          checked={state.archived}
          onCheckedChange={(checked) => onChange({ archived: checked === true })}
        />
        <label htmlFor={`${id}-archived`}>{t('filters.archived')}</label>
      </div>
    </>
  );
}

/** The list's filters: status, price, on sale now and the archive, kept in the address like the search. */
export function FilterBar({
  state,
  onChange,
}: {
  state: ProductListState;
  onChange: (change: FilterChange) => void;
}) {
  const t = useTranslations('web.products.list.filters');
  const count = activeFilterCount(state);
  const clear =
    count > 0 ? (
      <Button variant="ghost" size="sm" onClick={() => onChange(NO_FILTERS)}>
        {t('clear')}
      </Button>
    ) : null;
  return (
    <>
      <div className="hidden flex-wrap items-center gap-x-4 gap-y-2 lg:flex">
        <FilterFields state={state} onChange={onChange} stacked={false} />
        {clear}
      </div>
      <div className="lg:hidden">
        <Sheet
          title={t('title')}
          closeLabel={t('done')}
          trigger={
            <Button variant="outline">
              <SlidersHorizontal aria-hidden="true" />
              {count > 0 ? t('buttonCount', { count }) : t('button')}
            </Button>
          }
          footer={clear}
        >
          <FilterFields state={state} onChange={onChange} stacked />
        </Sheet>
      </div>
    </>
  );
}
