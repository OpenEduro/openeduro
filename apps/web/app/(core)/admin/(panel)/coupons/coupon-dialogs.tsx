'use client';

import { APPLIES_TO, CURRENCIES, ITEM_KINDS, PER_PERSON_MAX } from '@openeduro/coupons/rules';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FormField,
  Input,
  RadioCards,
  Select,
  Textarea,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  COUPON_AUDIENCES,
  couponErrors,
  fullDiscountWithoutLimit,
  newCouponValues,
  type CouponField,
  type CouponFieldError,
  type CouponFieldErrors,
  type CouponNotice,
  type CouponValues,
} from '../../../../../lib/coupon-forms';
import { RequiredLabel } from '../../../(auth)/form-kit';
import { createCouponAction, endCouponAction } from './actions';
import type { CouponItemOption, CouponRow } from './coupon-list';

function useCouponErrorText(): (error: CouponFieldError | undefined) => string | undefined {
  const t = useTranslations('web.coupons.errors');
  const tCoupons = useTranslations('coupons.errors');
  return (error) => {
    if (!error) return undefined;
    if (error.key === 'coupon') return tCoupons(error.code, { code: '' });
    return t(error.key, error.values);
  };
}

/**
 * "Nowy kupon" (mockup Coupons): the coupon's rules; it closes with a snackbar. Errors stay in the dialog. The screen
 * keeps it open or closed: its button in the empty state goes when the first coupon arrives, the dialog must not.
 */
export function NewCouponDialog({
  items,
  today,
  currency,
  open,
  onOpenChange,
  onCreated,
  onCloseAutoFocus,
}: {
  items: readonly CouponItemOption[];
  today: string;
  currency: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const t = useTranslations('web.coupons');
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t('create.title')}
      description={t('create.description')}
      closeLabel={t('close')}
    >
      <CouponForm
        items={items}
        initial={newCouponValues(today, currency)}
        onCancel={() => onOpenChange(false)}
        onSaved={() => {
          onCreated();
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

function CouponForm({
  items,
  initial,
  onCancel,
  onSaved,
}: {
  items: readonly CouponItemOption[];
  initial: CouponValues;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('web.coupons');
  const errorText = useCouponErrorText();
  const snackbar = useSnackbar();
  const router = useRouter();
  const ids = useId();
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<CouponFieldErrors>({});
  const [notice, setNotice] = useState<CouponNotice>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: CouponFieldErrors = { ...(submitted ? couponErrors(values) : {}), ...serverErrors };
  const error = (field: CouponField) => errorText(errors[field]);

  function change(next: Partial<CouponValues>) {
    setValues((current) => ({ ...current, ...next }));
    setServerErrors((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !(field in next))),
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (pendingRef.current) return;
    setSubmitted(true);
    if (Object.keys(couponErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setNotice(undefined);
    const result = await createCouponAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      snackbar.show(t('create.created', { code: values.code.trim().toUpperCase() }));
      onSaved();
      router.refresh();
      return;
    }
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      focusFirstInvalid();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  const text = (
    field: Exclude<CouponField, 'items' | 'emails'>,
    label: ReactNode,
    options: {
      hint?: string;
      type?: 'date';
      inputMode?: 'decimal' | 'numeric';
      mono?: boolean;
    } = {},
  ) => (
    <FormField
      id={`${ids}-${field}`}
      label={label}
      hint={error(field) ? undefined : options.hint}
      error={error(field)}
    >
      {(props) => (
        <Input
          {...props}
          type={options.type ?? 'text'}
          inputMode={options.inputMode}
          autoComplete="off"
          className={options.mono ? 'font-mono uppercase' : undefined}
          value={values[field]}
          onChange={(event) => change({ [field]: event.target.value })}
        />
      )}
    </FormField>
  );
  const currencyLabel = (code: string) => t(`currencies.${code}`);
  const showCurrency = values.kind === 'amount' || values.minimumAmount.trim() !== '';

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={save}
      aria-busy={pending || undefined}
      className="flex flex-col gap-4"
    >
      {notice ? <Alert tone="error">{t(`notices.${notice}`)}</Alert> : null}
      {text('code', <RequiredLabel>{t('fields.code')}</RequiredLabel>, {
        hint: t('fields.codeHint'),
        mono: true,
      })}
      <div className="flex flex-col gap-2">
        <span id={`${ids}-kind`} className="text-sm font-medium text-text-primary">
          <RequiredLabel>{t('fields.kind')}</RequiredLabel>
        </span>
        <RadioCards
          aria-labelledby={`${ids}-kind`}
          value={values.kind}
          onValueChange={(kind) => change({ kind: kind === 'amount' ? 'amount' : 'percent' })}
          options={(['percent', 'amount'] as const).map((kind) => ({
            value: kind,
            title: t(`kinds.${kind}.title`),
            description: t(`kinds.${kind}.description`),
          }))}
          className="sm:grid-cols-2"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {text(
          'value',
          <RequiredLabel>
            {values.kind === 'percent' ? t('fields.valuePercent') : t('fields.valueAmount')}
          </RequiredLabel>,
          { inputMode: values.kind === 'percent' ? 'numeric' : 'decimal' },
        )}
        {showCurrency ? (
          <FormField id={`${ids}-currency`} label={t('fields.currency')}>
            {(props) => (
              <Select
                {...props}
                value={values.currency}
                onChange={(event) => {
                  const chosen = CURRENCIES.find((code) => code === event.target.value);
                  if (chosen) change({ currency: chosen });
                }}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {currencyLabel(code)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        ) : null}
      </div>
      <FormField
        id={`${ids}-appliesTo`}
        label={<RequiredLabel>{t('fields.appliesTo')}</RequiredLabel>}
      >
        {(props) => (
          <Select
            {...props}
            value={values.appliesTo}
            onChange={(event) => {
              const chosen = APPLIES_TO.find((scope) => scope === event.target.value);
              if (chosen) change({ appliesTo: chosen });
            }}
          >
            {APPLIES_TO.map((scope) => (
              <option key={scope} value={scope}>
                {t(`appliesTo.${scope}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {values.appliesTo === 'items' ? (
        <ItemPicker
          id={`${ids}-items`}
          items={items}
          chosen={values.items}
          error={error('items')}
          onChange={(chosen) =>
            change({ items: chosen.map(({ kind, refId }) => ({ kind, refId })) })
          }
        />
      ) : null}
      <FormField id={`${ids}-audience`} label={t('fields.audience')}>
        {(props) => (
          <Select
            {...props}
            value={values.audience}
            onChange={(event) => {
              const chosen = COUPON_AUDIENCES.find((audience) => audience === event.target.value);
              if (chosen) change({ audience: chosen });
            }}
          >
            {COUPON_AUDIENCES.map((audience) => (
              <option key={audience} value={audience}>
                {t(`audiences.${audience}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {values.audience === 'emails' ? (
        <FormField
          id={`${ids}-emails`}
          label={<RequiredLabel>{t('fields.emails')}</RequiredLabel>}
          hint={error('emails') ? undefined : t('fields.emailsHint')}
          error={error('emails')}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              spellCheck={false}
              value={values.emails}
              onChange={(event) => change({ emails: event.target.value })}
            />
          )}
        </FormField>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {text('startsAt', <RequiredLabel>{t('fields.startsAt')}</RequiredLabel>, { type: 'date' })}
        {text('endsAt', t('fields.endsAt'), { type: 'date', hint: t('fields.endsAtHint') })}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {text('usesMax', t('fields.usesMax'), {
          hint: t('fields.usesMaxHint'),
          inputMode: 'numeric',
        })}
        {text('perPerson', <RequiredLabel>{t('fields.perPerson')}</RequiredLabel>, {
          hint: t('fields.perPersonHint', { max: PER_PERSON_MAX }),
          inputMode: 'numeric',
        })}
      </div>
      {text('minimumAmount', t('fields.minimumAmount'), {
        hint: t('fields.minimumAmountHint'),
        inputMode: 'decimal',
      })}
      {fullDiscountWithoutLimit(values) ? (
        <p
          role="note"
          className="rounded-lg bg-warning-background px-3 py-2.5 text-sm text-warning-foreground"
        >
          {t('create.fullDiscountWarning')}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button type="submit" aria-disabled={pending || undefined}>
          {t('create.submit')}
        </Button>
      </div>
    </form>
  );
}

/** "Wybrane kursy i produkty": the platform's courses and products to choose, grouped by kind. */
function ItemPicker({
  id,
  items,
  chosen,
  error,
  onChange,
}: {
  id: string;
  items: readonly CouponItemOption[];
  chosen: readonly { kind: string; refId: string }[];
  error: string | undefined;
  onChange: (chosen: CouponItemOption[]) => void;
}) {
  const t = useTranslations('web.coupons.items');
  const [filter, setFilter] = useState('');
  const isChosen = (item: CouponItemOption) =>
    chosen.some((other) => other.kind === item.kind && other.refId === item.refId);
  const term = filter.trim().toLocaleLowerCase();
  // Chosen items always show, whatever the filter.
  const shown = items.filter(
    (item) => isChosen(item) || term === '' || item.title.toLocaleLowerCase().includes(term),
  );
  return (
    <fieldset
      aria-describedby={error ? `${id}-error` : undefined}
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
    >
      <legend className="px-1 text-sm font-medium text-text-primary">
        <RequiredLabel>{t('legend')}</RequiredLabel>
      </legend>
      {items.length === 0 ? (
        <p className="text-sm text-text-secondary">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-filter`} className="sr-only">
            {t('filter')}
          </label>
          <Input
            id={`${id}-filter`}
            type="search"
            placeholder={t('filter')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        </div>
      )}
      <div className="flex max-h-48 flex-col gap-3 overflow-y-auto">
        {ITEM_KINDS.map((kind) => {
          const options = shown.filter((item) => item.kind === kind);
          if (options.length === 0) return null;
          return (
            <div
              key={kind}
              role="group"
              aria-labelledby={`${id}-${kind}`}
              className="flex flex-col gap-2"
            >
              <p id={`${id}-${kind}`} className="text-sm font-semibold">
                {t(`groups.${kind}`)}
              </p>
              <ul className="flex flex-col gap-2">
                {options.map((option) => {
                  const checkboxId = `${id}-${option.kind}-${option.refId}`;
                  return (
                    <li key={checkboxId} className="flex items-center gap-3">
                      <Checkbox
                        id={checkboxId}
                        checked={isChosen(option)}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                        onCheckedChange={(state) =>
                          onChange([
                            ...items.filter((item) => item !== option && isChosen(item)),
                            ...(state === true ? [option] : []),
                          ])
                        }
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
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/** "Zakończ teraz", with a confirmation: the coupon takes no more uses; the list keeps the focus. */
export function EndCouponDialog({
  coupon,
  trigger,
  fallbackFocus,
}: {
  coupon: Pick<CouponRow, 'id' | 'code'>;
  trigger: ReactNode;
  /** The row's button goes with the coupon's end: the focus goes here instead. */
  fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('web.coupons');
  const snackbar = useSnackbar();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const ended = useRef(false);

  async function end() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await endCouponAction(coupon.id).catch(() => null);
    setPending(false);
    if (!result?.ok) {
      setFailed(true);
      return;
    }
    ended.current = true;
    snackbar.show(t('end.ended', { code: coupon.code }));
    setOpen(false);
    router.refresh();
  }

  return (
    <Dialog
      trigger={trigger}
      open={open}
      onOpenChange={setOpen}
      title={t('end.title', { code: coupon.code })}
      closeLabel={t('close')}
      onCloseAutoFocus={(event) => {
        if (!ended.current) return;
        event.preventDefault();
        fallbackFocus.current?.focus();
      }}
    >
      <div className="flex flex-col gap-4">
        {failed ? <Alert tone="error">{t('notices.unexpected')}</Alert> : null}
        <p className="text-sm text-text-secondary">{t('end.description')}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {t('cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={end}>
            {t('end.confirm')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
