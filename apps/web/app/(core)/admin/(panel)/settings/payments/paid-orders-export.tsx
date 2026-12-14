'use client';

import { Alert, Button, FormField, Input, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import {
  PAID_ORDERS_MAX_DAYS,
  csvFilename,
  paidOrdersHref,
  rangeErrors,
  type CsvNotice,
  type RangeErrors,
  type RangeValues,
} from '../../../../../../lib/invoicing-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { useCsvDownload } from './csv-download';

/**
 * "Eksport CSV" (PLAN 3 invoicing, ADR 0033): the paid orders of a period with their billing data and documents, for
 * every seller and the only record without an invoicing service. The dates are checked here first and again by the
 * settings' CSV route; the file is fetched and saved without leaving the page, so the route's refusal (a period with
 * more paid orders than one file takes) shows under the dates.
 */
export function PaidOrdersExport({ initial }: { initial: RangeValues }) {
  const t = useTranslations('web.settings.invoicing');
  const ids = useId();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<RangeErrors>({});
  const [notice, setNotice] = useState<CsvNotice>();
  const { download, pending, started, reset } = useCsvDownload();
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: RangeErrors = { ...(submitted ? rangeErrors(values) : {}), ...serverErrors };
  const errorText = (field: keyof RangeValues) => {
    const error = errors[field];
    return error ? t(`export.errors.${error.key}`, error.values) : undefined;
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(rangeErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    const result = await download(
      paidOrdersHref(values),
      csvFilename('paid-orders', values.from, values.to),
    );
    if (!result || result.ok) return;
    if (result.failure.kind === 'field') {
      setServerErrors({ [result.failure.field]: result.failure.error });
      focusFirstInvalid();
      return;
    }
    setNotice(result.failure.notice);
  }

  function change(field: keyof RangeValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors({});
    reset();
  }

  const toError = errorText('to');
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby="paid-orders-title"
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`download.${notice}`)}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {(['from', 'to'] as const).map((field) => (
          <FormField
            key={field}
            id={`${ids}-${field}`}
            label={<RequiredLabel>{t(`export.${field}`)}</RequiredLabel>}
            hint={
              field === 'to' && !toError
                ? t('export.rangeHint', { max: PAID_ORDERS_MAX_DAYS })
                : undefined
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
                onChange={(event) => change(field, event.target.value)}
              />
            )}
          </FormField>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" aria-disabled={pending || undefined}>
          {t('export.download')}
        </Button>
        <p role="status" className="text-sm font-medium text-success-foreground">
          {started ? t('download.started') : null}
        </p>
      </div>
    </form>
  );
}
