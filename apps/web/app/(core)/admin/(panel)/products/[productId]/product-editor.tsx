'use client';

import {
  PRODUCT_CURRENCIES,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_STATUSES,
  PRODUCT_TITLE_MAX_LENGTH,
  type ProductKind,
} from '@openeduro/products/rules';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  FormField,
  Input,
  SaveBar,
  Select,
  Tabs,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  errorCountByTab,
  firstTabWithError,
  productErrors,
  PRODUCT_TABS,
  type ProductContent,
  type ProductField,
  type ProductFieldErrors,
  type ProductNotice,
  type ProductTab,
  type ProductValues,
} from '../../../../../../lib/product-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { useProductErrorText, withoutField } from '../editor-errors';
import { saveProductAction } from './actions';
import { BundleItemsField } from './bundle-items';
import type { BundleCandidate, ProductFileView } from './editor-types';
import { ProductFiles } from './product-files';

/** The values as saved: trimmed, without price parts that go unsaved while there is no price. */
function savedValues(values: ProductValues): ProductValues {
  const price = values.price.trim();
  return {
    ...values,
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim(),
    price,
    compareAt: price === '' ? '' : values.compareAt.trim(),
    installments: price === '' ? '' : values.installments.trim(),
  };
}

/** A checkbox with its label and hint (mockup ProductEditor: "lead magnet", "double opt-in"). */
function CheckField({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        aria-describedby={`${id}-hint`}
        onCheckedChange={(state) => onChange(state === true)}
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium text-text-primary">
          {label}
        </label>
        <p id={`${id}-hint`} className="text-sm text-text-secondary">
          {hint}
        </p>
      </div>
    </div>
  );
}

/**
 * Mockup `ProductEditor` (PLAN 3): the tabs Podstawowe, Cena, Zawartość and Dostępność, saved from the sticky bar.
 * A failed save opens the first tab with an error and focuses its field. Files are saved one by one, at once.
 */
export function ProductEditor({
  productId,
  kind,
  initial,
  files,
  candidates,
}: {
  productId: string;
  kind: ProductKind;
  initial: ProductValues;
  files: readonly ProductFileView[];
  candidates: readonly BundleCandidate[];
}) {
  const t = useTranslations('web.products.editor');
  const errorText = useProductErrorText();
  const [baseline, setBaseline] = useState(initial);
  const [values, setValues] = useState(initial);
  const [tab, setTab] = useState<ProductTab>('basics');
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<ProductFieldErrors>({});
  const [notice, setNotice] = useState<ProductNotice>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  // The errors' tab and fields render first; then the focus moves to the first invalid one.
  const [focusPending, setFocusPending] = useState(false);
  useEffect(() => {
    if (!focusPending) return;
    setFocusPending(false);
    focusFirstInvalid();
  }, [focusPending, focusFirstInvalid]);
  const content: ProductContent = {
    kind,
    files: files.length,
    savedItems: baseline.items.length,
    savedStatus: baseline.status,
  };
  const errors: ProductFieldErrors = {
    ...(submitted ? productErrors(values, content) : {}),
    ...serverErrors,
  };
  const counts = errorCountByTab(errors);
  const error = (field: ProductField) => errorText(errors[field]);

  function change(next: Partial<ProductValues>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
    setServerErrors((current) =>
      Object.keys(next).reduce((rest, field) => withoutField(rest, field), current),
    );
  }

  /** Shows the errors: the first tab with one opens, and its first invalid field gets the focus. */
  function showErrors(found: ProductFieldErrors) {
    setTab((current) => firstTabWithError(found) ?? current);
    setFocusPending(true);
  }

  function cancel() {
    setValues(baseline);
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setServerErrors({});
    setNotice(undefined);
    setSaved(false);
    const found = productErrors(values, content);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveProductAction(productId, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      const next = savedValues(values);
      setBaseline(next);
      setValues(next);
      setSaved(true);
      return;
    }
    const failure = result?.failure;
    if (failure?.kind === 'fields') {
      setServerErrors(failure.fields);
      showErrors(failure.fields);
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  const textField = (
    field: 'price' | 'compareAt' | 'installments' | 'saleFrom' | 'saleTo',
    options: { label: ReactNode; hint?: string; type?: 'date'; inputMode?: 'decimal' | 'numeric' },
  ) => (
    <FormField
      id={field}
      label={options.label}
      hint={error(field) ? undefined : options.hint}
      error={error(field)}
    >
      {(props) => (
        <Input
          {...props}
          type={options.type ?? 'text'}
          inputMode={options.inputMode}
          autoComplete="off"
          value={values[field]}
          onChange={(event) => change({ [field]: event.target.value })}
        />
      )}
    </FormField>
  );

  const basics = (
    <div className="flex flex-col gap-4">
      <FormField
        id="title"
        label={<RequiredLabel>{t('fields.title')}</RequiredLabel>}
        aside={t('counter', { count: values.title.length, max: PRODUCT_TITLE_MAX_LENGTH })}
        error={error('title')}
      >
        {(field) => (
          <Input
            {...field}
            required
            value={values.title}
            onChange={(event) => change({ title: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id="slug"
        label={<RequiredLabel>{t('fields.slug')}</RequiredLabel>}
        hint={error('slug') ? undefined : t('fields.slugHint')}
        error={error('slug')}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="off"
            spellCheck={false}
            value={values.slug}
            onChange={(event) => change({ slug: event.target.value })}
          />
        )}
      </FormField>
      <FormField
        id="description"
        label={t('fields.description')}
        aside={t('counter', {
          count: values.description.length,
          max: PRODUCT_DESCRIPTION_MAX_LENGTH,
        })}
        hint={error('description') ? undefined : t('fields.descriptionHint')}
        error={error('description')}
      >
        {(field) => (
          <Textarea
            {...field}
            value={values.description}
            onChange={(event) => change({ description: event.target.value })}
          />
        )}
      </FormField>
    </div>
  );

  const price = (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        {textField('price', {
          label: t('fields.price'),
          hint: t('fields.priceHint'),
          inputMode: 'decimal',
        })}
        <FormField id="currency" label={<RequiredLabel>{t('fields.currency')}</RequiredLabel>}>
          {(field) => (
            <Select
              {...field}
              value={values.currency}
              onChange={(event) => {
                const chosen = PRODUCT_CURRENCIES.find((code) => code === event.target.value);
                if (chosen) change({ currency: chosen });
              }}
            >
              {PRODUCT_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {textField('compareAt', {
          label: t('fields.compareAt'),
          hint: t('fields.compareAtHint'),
          inputMode: 'decimal',
        })}
        {textField('installments', {
          label: t('fields.installments'),
          hint: t('fields.installmentsHint'),
          inputMode: 'numeric',
        })}
      </div>
      <CheckField
        id="leadMagnet"
        label={t('fields.leadMagnet')}
        hint={t('fields.leadMagnetHint')}
        checked={values.leadMagnet}
        onChange={(leadMagnet) => change({ leadMagnet })}
      />
      <CheckField
        id="requireConfirmation"
        label={t('fields.requireConfirmation')}
        hint={t('fields.requireConfirmationHint')}
        checked={values.requireConfirmation}
        onChange={(requireConfirmation) => change({ requireConfirmation })}
      />
    </div>
  );

  const contents =
    kind === 'file' ? (
      <ProductFiles productId={productId} files={files} />
    ) : (
      <BundleItemsField
        id="items"
        candidates={candidates}
        items={values.items}
        error={error('items')}
        onChange={(items) => change({ items })}
      />
    );

  const availability = (
    <div className="flex flex-col gap-4">
      <FormField
        id="status"
        label={<RequiredLabel>{t('fields.status')}</RequiredLabel>}
        hint={error('status') ? undefined : t('fields.statusHint')}
        error={error('status')}
      >
        {(field) => (
          <Select
            {...field}
            value={values.status}
            onChange={(event) => {
              const chosen = PRODUCT_STATUSES.find((status) => status === event.target.value);
              if (chosen) change({ status: chosen });
            }}
            className="sm:max-w-xs"
          >
            {PRODUCT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`statuses.${status}`)}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        {textField('saleFrom', {
          label: t('fields.saleFrom'),
          hint: t('fields.saleFromHint'),
          type: 'date',
        })}
        {textField('saleTo', {
          label: t('fields.saleTo'),
          hint: t('fields.saleToHint'),
          type: 'date',
        })}
      </div>
    </div>
  );

  const panels: Record<ProductTab, ReactNode> = {
    basics,
    price,
    content: contents,
    availability,
  };

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <Tabs
        label={t('tabs.label')}
        value={tab}
        onValueChange={(next) => {
          const chosen = PRODUCT_TABS.find((item) => item === next);
          if (chosen) setTab(chosen);
        }}
        tabs={PRODUCT_TABS.map((id) => ({
          value: id,
          label: (
            <span className="flex items-center gap-2">
              {t(`tabs.${id}`)}
              {counts[id] > 0 ? (
                <Badge variant="danger">
                  <span aria-hidden="true">{counts[id]}</span>
                  <span className="sr-only">{t('tabs.errors', { count: counts[id] })}</span>
                </Badge>
              ) : null}
            </span>
          ),
          content: panels[id],
        }))}
      />
      <SaveBar
        saveLabel={t('save')}
        extra={
          <>
            <span role="status" className="text-sm text-success-foreground">
              {saved ? t('saved') : null}
            </span>
            <Button variant="ghost" onClick={cancel}>
              {t('cancel')}
            </Button>
          </>
        }
      />
    </form>
  );
}
