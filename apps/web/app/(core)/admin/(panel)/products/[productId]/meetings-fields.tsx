'use client';

import { PRODUCT_MEETINGS_MAX, PRODUCT_MEETINGS_MIN } from '@openeduro/products/rules';
import { Button, FormField, Input, Link, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import type { ProductValues } from '../../../../../../lib/product-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import type { MeetingTypeOption } from './editor-types';

/** Mockup `ProductEditor`, "Zawartość" of meetings (ADR 0058): how many of which type the buyer books. */
export function MeetingsFields({
  types,
  values,
  errors,
  onChange,
}: {
  types: readonly MeetingTypeOption[];
  values: Pick<ProductValues, 'meetingType' | 'meetingCount'>;
  errors: { meetingType: string | undefined; meetingCount: string | undefined };
  onChange: (next: Partial<ProductValues>) => void;
}) {
  const t = useTranslations('web.products.editor.meetings');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {types.length === 0 ? (
        <div className="flex flex-col items-start gap-3 sm:col-span-2">
          <p className="text-sm text-text-secondary">{t('none')}</p>
          <Button asChild variant="outline">
            <Link href="/admin/bookings/availability">{t('add')}</Link>
          </Button>
        </div>
      ) : null}
      <FormField
        id="meetingType"
        label={<RequiredLabel>{t('type')}</RequiredLabel>}
        hint={errors.meetingType ? undefined : t('typeHint')}
        error={errors.meetingType}
      >
        {(field) => (
          <Select
            {...field}
            value={values.meetingType}
            onChange={(event) => onChange({ meetingType: event.target.value })}
          >
            <option value="">{t('choose')}</option>
            {types.map(({ id, name, minutes }) => (
              <option key={id} value={id}>
                {t('option', { name, minutes })}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        id="meetingCount"
        label={<RequiredLabel>{t('count')}</RequiredLabel>}
        hint={
          errors.meetingCount
            ? undefined
            : t('countHint', { min: PRODUCT_MEETINGS_MIN, max: PRODUCT_MEETINGS_MAX })
        }
        error={errors.meetingCount}
      >
        {(field) => (
          <Input
            {...field}
            inputMode="numeric"
            autoComplete="off"
            value={values.meetingCount}
            onChange={(event) => onChange({ meetingCount: event.target.value })}
          />
        )}
      </FormField>
    </div>
  );
}
