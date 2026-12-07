'use client';

import { Button, FormField, Input, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import {
  PAID_ORDERS_CSV_PATH,
  PAID_ORDERS_MAX_DAYS,
  rangeErrors,
  type RangeValues,
} from '../../../../../../lib/invoicing-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';

/**
 * "Eksport CSV" (PLAN 3 invoicing, ADR 0033): the paid orders of a period with their billing data and documents, for
 * every seller and the only record without an invoicing service. A plain GET form to the settings' CSV route: the
 * browser downloads the file; the dates are checked here first and again by the route.
 */
export function PaidOrdersExport({ initial }: { initial: RangeValues }) {
  const t = useTranslations('web.settings.invoicing.export');
  const ids = useId();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = submitted ? rangeErrors(values) : {};
  const errorText = (field: keyof RangeValues) => {
    const error = errors[field];
    return error ? t(`errors.${error.key}`, error.values) : undefined;
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    setSubmitted(true);
    if (Object.keys(rangeErrors(values)).length === 0) return;
    event.preventDefault();
    focusFirstInvalid();
  }

  const toError = errorText('to');
  return (
    <form
      ref={formRef}
      method="get"
      action={PAID_ORDERS_CSV_PATH}
      noValidate
      onSubmit={submit}
      aria-labelledby="paid-orders-title"
      className="flex flex-col gap-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {(['from', 'to'] as const).map((field) => (
          <FormField
            key={field}
            id={`${ids}-${field}`}
            label={<RequiredLabel>{t(field)}</RequiredLabel>}
            hint={
              field === 'to' && !toError ? t('rangeHint', { max: PAID_ORDERS_MAX_DAYS }) : undefined
            }
            error={errorText(field)}
          >
            {(props) => (
              <Input
                {...props}
                type="date"
                name={field}
                required
                value={values[field]}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field]: event.target.value }))
                }
              />
            )}
          </FormField>
        ))}
      </div>
      <Button type="submit" variant="outline" className="self-start">
        {t('download')}
      </Button>
    </form>
  );
}
