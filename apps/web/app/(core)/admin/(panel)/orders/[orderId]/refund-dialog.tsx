'use client';

import { REFUND_NOTE_MAX, REFUND_REASONS } from '@openeduro/payments/rules';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormField,
  Input,
  Select,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  isPartialRefund,
  newRefundValues,
  refundErrors,
  type RefundField,
  type RefundFieldErrors,
  type RefundNotice,
  type RefundValues,
} from '../../../../../../lib/order-forms';
import { formatMoney } from '../../../../../../lib/price-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { refundOrderAction } from './actions';

/**
 * "Zwróć środki" (mockup OrderDetail, ADR 0037): an amount up to what is left (in part too), a reason ("Inny" with a
 * description), "Odbierz dostęp" for a refund in part (unticked: a partial refund is usually a discount afterwards)
 * and the confirmation. Errors stay in the dialog; it closes with a snackbar.
 */
export function RefundDialog({
  orderId,
  number,
  total,
  refundable,
  currency,
  method,
  hasInvoice,
}: {
  orderId: string;
  number: number;
  total: number;
  /** What is left to refund, in minor units. */
  refundable: number;
  currency: string;
  /** The payment method as the panel names it; null when unknown. */
  method: string | null;
  hasInvoice: boolean;
}) {
  const t = useTranslations('web.orders');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const money = formatMoney(total, currency, locale);
  return (
    <Dialog
      trigger={<Button variant="outline">{t('detail.refund')}</Button>}
      open={open}
      onOpenChange={setOpen}
      title={t('refund.title')}
      description={
        method
          ? t('refund.description', { number, total: money, method })
          : t('refund.descriptionNoMethod', { number, total: money })
      }
      closeLabel={t('refund.close')}
    >
      {open ? (
        <RefundForm
          orderId={orderId}
          refundable={refundable}
          currency={currency}
          hasInvoice={hasInvoice}
          onCancel={() => setOpen(false)}
          onDone={() => setOpen(false)}
        />
      ) : null}
    </Dialog>
  );
}

function RefundForm({
  orderId,
  refundable,
  currency,
  hasInvoice,
  onCancel,
  onDone,
}: {
  orderId: string;
  refundable: number;
  currency: string;
  hasInvoice: boolean;
  onCancel: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('web.orders.refund');
  const locale = useLocale();
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [values, setValues] = useState<RefundValues>(() => newRefundValues(refundable));
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<RefundFieldErrors>({});
  const [notice, setNotice] = useState<RefundNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const max = formatMoney(refundable, currency, locale);
  const errors: RefundFieldErrors = {
    ...(submitted ? refundErrors(values, refundable) : {}),
    ...serverErrors,
  };
  const partial = isPartialRefund(values, refundable);

  const error = (field: RefundField): string | undefined => {
    const found = errors[field];
    if (!found) return undefined;
    if (found.key === 'amountMax') return t('errors.amountMax', { max });
    return 'values' in found ? t(`errors.${found.key}`, found.values) : t(`errors.${found.key}`);
  };

  function change(next: Partial<RefundValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !(field in next))),
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (Object.keys(refundErrors(values, refundable)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await refundOrderAction(orderId, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('done'));
      onDone();
      router.refresh();
      return;
    }
    if (result && 'fields' in result) {
      setServerErrors(result.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(result && 'notice' in result ? result.notice : 'unexpected');
  }

  const noteLength = values.note.trim().length;
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      <FormField
        id={`${ids}-amount`}
        label={<RequiredLabel>{t('amount')}</RequiredLabel>}
        hint={error('amount') ? undefined : t('amountHint', { max })}
        error={error('amount')}
      >
        {(props) => (
          <div className="flex items-center gap-2">
            <Input
              {...props}
              inputMode="decimal"
              autoComplete="off"
              className="max-w-40 tabular-nums"
              value={values.amount}
              onChange={(event) => change({ amount: event.target.value })}
            />
            <span className="text-sm text-text-secondary">{currency}</span>
          </div>
        )}
      </FormField>
      <FormField
        id={`${ids}-reason`}
        label={<RequiredLabel>{t('reason')}</RequiredLabel>}
        error={error('reason')}
      >
        {(props) => (
          <Select
            {...props}
            value={values.reason}
            onChange={(event) => {
              const chosen = REFUND_REASONS.find((reason) => reason === event.target.value);
              change({ reason: chosen ?? '' });
            }}
          >
            <option value="">{t('choose')}</option>
            {REFUND_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {t(`reasons.${reason}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        id={`${ids}-note`}
        label={
          values.reason === 'other' ? <RequiredLabel>{t('note')}</RequiredLabel> : t('noteOptional')
        }
        hint={
          error('note') ? undefined : t('noteCount', { length: noteLength, max: REFUND_NOTE_MAX })
        }
        error={error('note')}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={values.note}
            onChange={(event) => change({ note: event.target.value })}
          />
        )}
      </FormField>
      {partial ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-start gap-2">
            <Checkbox
              id={`${ids}-closeAccess`}
              className="mt-0.5"
              checked={values.closeAccess}
              aria-describedby={`${ids}-closeAccess-hint`}
              onCheckedChange={(state) => change({ closeAccess: state === true })}
            />
            <label htmlFor={`${ids}-closeAccess`} className="text-sm">
              {t('closeAccess')}
            </label>
          </div>
          <p id={`${ids}-closeAccess-hint`} className="text-sm text-text-secondary">
            {t('closeAccessHint')}
          </p>
        </div>
      ) : (
        <p className="text-sm text-text-secondary">{t('wholeClosesAccess')}</p>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-confirm`}
            className="mt-0.5"
            checked={values.confirm}
            aria-required
            aria-invalid={error('confirm') ? true : undefined}
            aria-describedby={error('confirm') ? `${ids}-confirm-error` : undefined}
            onCheckedChange={(state) => change({ confirm: state === true })}
          />
          <label htmlFor={`${ids}-confirm`} className="text-sm">
            {t('confirm')}
          </label>
        </div>
        {error('confirm') ? (
          <p id={`${ids}-confirm-error`} className="text-sm text-danger-foreground">
            {error('confirm')}
          </p>
        ) : null}
      </div>
      <p
        role="note"
        className="rounded-lg bg-info-background px-3 py-2.5 text-sm text-info-foreground"
      >
        {hasInvoice ? t('infoInvoice') : t('info')}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" variant="destructive" aria-disabled={pending || undefined}>
          {t('submit')}
        </Button>
      </div>
    </form>
  );
}
