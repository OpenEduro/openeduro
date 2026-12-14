'use client';

import { EXEMPTION_BASES, type VatRate } from '@openeduro/invoicing/rules';
import { Alert, FormField, SaveBar, Select, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  invoiceDataErrors,
  type InvoiceDataErrors,
  type InvoiceDataValues,
} from '../../../../../../lib/invoicing-forms';
import type { SellerValues } from '../../../../../../lib/onboarding-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { InvoiceStep } from '../../../onboarding/steps';
import { saveInvoiceDataAction } from './invoicing-actions';
import { useRateLabel } from './rate-label';

const NO_ERRORS: InvoiceDataErrors = { seller: {}, settings: {} };

/**
 * "Dane do faktur" of mockup SettingsPayments (PLAN 3 invoicing, ADR 0033): the onboarding step's seller fields
 * (`InvoiceStep`, reused as it is), then the exemption basis of a VAT-exempt business and the default VAT rate of a VAT
 * payer. The mockup's "Numeracja faktur" is not here: the invoicing service numbers the documents.
 */
export function InvoiceDataForm({
  initial,
  rates,
}: {
  initial: InvoiceDataValues;
  rates: readonly VatRate[];
}) {
  const t = useTranslations('web.settings.invoicing.data');
  const tInvoicing = useTranslations('invoicing');
  const rateLabel = useRateLabel();
  const ids = useId();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState(NO_ERRORS);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const codes = rates.map((rate) => rate.code);
  const local = submitted ? invoiceDataErrors(values, codes) : NO_ERRORS;
  const errors: InvoiceDataErrors = {
    seller: { ...local.seller, ...serverErrors.seller },
    settings: { ...local.settings, ...serverErrors.settings },
  };
  const settingError = (field: 'exemptionBasis' | 'defaultRate') => {
    const error = errors.settings[field];
    return error ? t(`errors.${error.key}`) : undefined;
  };
  const { seller } = values;
  const business = seller.kind !== 'private';

  function change(next: Partial<InvoiceDataValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors(NO_ERRORS);
    setDone(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setFailed(false);
    setDone(false);
    const found = invoiceDataErrors(values, codes);
    if (Object.keys(found.seller).length + Object.keys(found.settings).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveInvoiceDataAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSubmitted(false);
      setDone(true);
      return;
    }
    if (result && 'fields' in result) {
      setServerErrors(result.fields);
      focusFirstInvalid();
      return;
    }
    setFailed(true);
  }

  const exemptionError = settingError('exemptionBasis');
  const rateError = settingError('defaultRate');
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      aria-labelledby="invoice-data-title"
      className="flex flex-col gap-4"
    >
      {failed ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
      <InvoiceStep
        values={seller}
        onChange={(next: SellerValues) => change({ seller: next })}
        errors={errors.seller}
      />
      {business && seller.vatStatus === 'exempt' ? (
        <FormField
          id={`${ids}-exemption`}
          label={<RequiredLabel>{t('exemptionBasis')}</RequiredLabel>}
          hint={exemptionError ? undefined : t('exemptionHint')}
          error={exemptionError}
        >
          {(field) => (
            <Select
              {...field}
              required
              value={values.exemptionBasis}
              onChange={(event) => change({ exemptionBasis: event.target.value })}
            >
              <option value="">{t('choose')}</option>
              {EXEMPTION_BASES.map((basis) => (
                <option key={basis} value={basis}>
                  {tInvoicing(`exemptionBases.${basis}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      {business && seller.vatStatus === 'active' ? (
        <FormField
          id={`${ids}-rate`}
          label={<RequiredLabel>{t('defaultRate')}</RequiredLabel>}
          hint={rateError ? undefined : t('defaultRateHint')}
          error={rateError}
        >
          {(field) => (
            <Select
              {...field}
              required
              value={values.defaultRate}
              onChange={(event) => change({ defaultRate: event.target.value })}
            >
              <option value="">{t('choose')}</option>
              {rates.map((rate) => (
                <option key={rate.code} value={rate.code}>
                  {rateLabel(rate)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      <SaveBar
        saveLabel={t('save')}
        extra={
          <span role="status" className="text-sm font-medium text-success-foreground">
            {done ? t('saved') : null}
          </span>
        }
      />
    </form>
  );
}
