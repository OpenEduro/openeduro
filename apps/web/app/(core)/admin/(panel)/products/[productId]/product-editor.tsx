'use client';

import {
  PRODUCT_CURRENCIES,
  PRODUCT_DESCRIPTION_MAX_LENGTH,
  PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
  PRODUCT_TITLE_MAX_LENGTH,
  type ProductKind,
  type ProductStatus,
} from '@openeduro/products/rules';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  cn,
  FormField,
  Input,
  SaveBar,
  Select,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  errorCountBySection,
  priceSummary,
  productErrors,
  PRODUCT_SECTIONS,
  saleMoment,
  type ProductContent,
  type ProductField,
  type ProductFieldErrors,
  type ProductNotice,
  type ProductSection,
  type ProductValues,
} from '../../../../../../lib/product-forms';
import { useNow } from '../../../../../../lib/use-now';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { CoverField } from '../../../cover-field';
import { RichTextEditor } from '../../../rich-text-editor';
import { useProductErrorText, withoutField } from '../editor-errors';
import { saveProductAction } from './actions';
import { BundleItemsField } from './bundle-items';
import { EditorSidebar, type SidebarProduct } from './editor-sidebar';
import type { BundleCandidate, MeetingTypeOption, ProductFileView } from './editor-types';
import { MeetingsFields } from './meetings-fields';
import { PricePreview } from './price-preview';
import type { ProductStats } from './product';
import { ProductFiles } from './product-files';

/** The values as saved: trimmed, without price parts that go unsaved while there is no price. */
function savedValues(values: ProductValues): ProductValues {
  const price = values.price.trim();
  return {
    ...values,
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim(),
    longDescription: values.longDescription.trim() ? values.longDescription : '',
    price,
    compareAt: price === '' ? '' : values.compareAt.trim(),
    installments: price === '' ? '' : values.installments.trim(),
    promoPrice: values.promoPrice.trim(),
  };
}

/** A section of the editor: a card with its heading, which the section list links to. */
function EditorSection({
  id,
  title,
  errors,
  children,
}: {
  id: ProductSection;
  title: string;
  errors: number;
  children: ReactNode;
}) {
  const t = useTranslations('web.products.editor');
  return (
    <section
      id={`section-${id}`}
      aria-labelledby={`section-${id}-title`}
      className="flex scroll-mt-20 flex-col gap-4 rounded-xl border border-border bg-surface p-5"
    >
      <h2 id={`section-${id}-title`} className="flex items-center gap-2 text-lg font-semibold">
        {title}
        {errors > 0 ? (
          <Badge variant="danger">
            <span aria-hidden="true">{errors}</span>
            <span className="sr-only">{t('tabs.errors', { count: errors })}</span>
          </Badge>
        ) : null}
      </h2>
      {children}
    </section>
  );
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
 * Mockup `ProductEditor` as a workspace (PLAN 3, ADR 0035): the sections Podstawowe, Cena, Zawartość and Dostępność
 * on one page, saved from the sticky bar, with the sidebar of status, link, numbers and actions. A failed save
 * focuses the first invalid field. Files and the cover are saved one by one, at once.
 */
export function ProductEditor({
  productId,
  kind,
  initial,
  files,
  candidates,
  meetingTypes,
  product,
  coverFileId,
  mediaBase,
  origin,
  stats,
  now: serverNow,
  timeZone,
}: {
  productId: string;
  kind: ProductKind;
  initial: ProductValues;
  files: readonly ProductFileView[];
  candidates: readonly BundleCandidate[];
  meetingTypes: readonly MeetingTypeOption[];
  product: SidebarProduct;
  coverFileId: string | null;
  mediaBase: string;
  origin: string;
  stats: ProductStats;
  /** The server's render time (ISO): the price preview and the countdown judge by it. */
  now: string;
  /** The platform's time zone: the windows are its dates and times. */
  timeZone: string;
}) {
  const t = useTranslations('web.products.editor');
  const errorText = useProductErrorText();
  const now = new Date(useNow(serverNow));
  const [baseline, setBaseline] = useState(initial);
  const [current, setValues] = useState(initial);
  const values = current;
  // The server's values change after a refresh (archive, restore, another tab's save). An untouched form takes them;
  // one being edited keeps what the creator typed.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    const changed = JSON.stringify(seen) !== JSON.stringify(initial);
    if (changed && JSON.stringify(current) === JSON.stringify(baseline)) {
      setBaseline(initial);
      setValues(initial);
    }
  }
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
    savedItems: kind === 'meetings' ? Number(Boolean(baseline.meetingType)) : baseline.items.length,
    savedStatus: baseline.status,
  };
  const errors: ProductFieldErrors = {
    ...(submitted ? productErrors(values, content) : {}),
    ...serverErrors,
  };
  const counts = errorCountBySection(errors);
  const longDescriptionLabel = useId();
  const error = (field: ProductField) => errorText(errors[field]);

  function change(next: Partial<ProductValues>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
    setServerErrors((current) =>
      Object.keys(next).reduce((rest, field) => withoutField(rest, field), current),
    );
  }

  /** Shows the errors: once they render, the first invalid field gets the focus. */
  function showErrors() {
    setFocusPending(true);
  }

  /** A lead magnet costs 0, with no struck-through price, installments or promo. */
  function changeLeadMagnet(leadMagnet: boolean) {
    change(
      leadMagnet
        ? {
            leadMagnet,
            price: '0',
            compareAt: '',
            installments: '',
            promoPrice: '',
            promoFrom: '',
            promoTo: '',
          }
        : { leadMagnet },
    );
  }

  function cancel() {
    setValues(baseline);
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setSaved(false);
  }

  async function submit(event?: FormEvent<HTMLFormElement>, override: Partial<ProductValues> = {}) {
    event?.preventDefault();
    if (pendingRef.current) return;
    const values = { ...current, ...override };
    if (Object.keys(override).length > 0) setValues(values);
    setSubmitted(true);
    setServerErrors({});
    setNotice(undefined);
    setSaved(false);
    const found = productErrors(values, content);
    if (Object.keys(found).length > 0) {
      showErrors();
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
      showErrors();
      return;
    }
    setNotice(failure?.kind === 'notice' ? failure.notice : 'unexpected');
  }

  const textField = (
    field:
      | 'price'
      | 'compareAt'
      | 'installments'
      | 'saleFrom'
      | 'saleTo'
      | 'promoPrice'
      | 'promoFrom'
      | 'promoTo',
    options: {
      label: ReactNode;
      hint?: string;
      type?: 'datetime-local';
      inputMode?: 'decimal' | 'numeric';
      disabled?: boolean;
    },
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
          disabled={options.disabled}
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
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span id={longDescriptionLabel} className="text-sm font-medium text-text-primary">
            {t('fields.longDescription')}
          </span>
          <span className="font-mono text-xs text-text-secondary tabular-nums">
            {t('counter', {
              count: values.longDescription.length,
              max: PRODUCT_LONG_DESCRIPTION_MAX_LENGTH,
            })}
          </span>
        </div>
        <RichTextEditor
          value={values.longDescription}
          onChange={(longDescription) => change({ longDescription })}
          labelId={longDescriptionLabel}
          describedBy={error('longDescription') ? 'longDescription-error' : 'longDescription-hint'}
          invalid={Boolean(error('longDescription'))}
        />
        {error('longDescription') ? (
          <p id="longDescription-error" className="text-sm text-danger-foreground">
            {error('longDescription')}
          </p>
        ) : (
          <p id="longDescription-hint" className="text-sm text-text-secondary">
            {t('fields.longDescriptionHint')}
          </p>
        )}
      </div>
      <CoverField
        item={{ kind: 'product', id: productId }}
        mediaBase={mediaBase}
        initial={coverFileId}
      />
    </div>
  );

  const lead = values.leadMagnet;
  const price = (
    <div className="flex flex-col gap-4">
      <CheckField
        id="leadMagnet"
        label={t('fields.leadMagnet')}
        hint={t('fields.leadMagnetHint')}
        checked={values.leadMagnet}
        onChange={changeLeadMagnet}
      />
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        {textField('price', {
          label: t('fields.price'),
          hint: t('fields.priceHint'),
          inputMode: 'decimal',
          disabled: lead,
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
          disabled: lead,
        })}
        {textField('installments', {
          label: t('fields.installments'),
          hint: t('fields.installmentsHint'),
          inputMode: 'numeric',
          disabled: lead,
        })}
      </div>
      <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-4" disabled={lead}>
        <legend className="px-1 text-sm font-medium">{t('fields.promo')}</legend>
        <p className="text-sm text-text-secondary">{t('fields.promoHint')}</p>
        {textField('promoPrice', {
          label: t('fields.promoPrice'),
          inputMode: 'decimal',
          disabled: lead,
        })}
        <div className="grid gap-4 sm:grid-cols-2">
          {textField('promoFrom', {
            label: t('fields.promoFrom'),
            hint: t('fields.timeZone', { zone: timeZone }),
            type: 'datetime-local',
            disabled: lead,
          })}
          {textField('promoTo', {
            label: t('fields.promoTo'),
            hint: t('fields.timeZone', { zone: timeZone }),
            type: 'datetime-local',
            disabled: lead,
          })}
        </div>
      </fieldset>
      <PricePreview summary={priceSummary(values, timeZone, now)} currency={values.currency} />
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
    ) : kind === 'meetings' ? (
      <MeetingsFields
        types={meetingTypes}
        values={values}
        errors={{ meetingType: error('meetingType'), meetingCount: error('meetingCount') }}
        onChange={change}
      />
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
      <p className="text-sm text-text-secondary">{t('fields.statusHint')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {textField('saleFrom', {
          label: t('fields.saleFrom'),
          hint: `${t('fields.saleFromHint')} ${t('fields.timeZone', { zone: timeZone })}`,
          type: 'datetime-local',
        })}
        {textField('saleTo', {
          label: t('fields.saleTo'),
          hint: `${t('fields.saleToHint')} ${t('fields.timeZone', { zone: timeZone })}`,
          type: 'datetime-local',
        })}
      </div>
    </div>
  );

  const sections: Record<ProductSection, ReactNode> = {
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
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          <nav aria-label={t('tabs.label')} className="flex flex-wrap gap-1">
            {PRODUCT_SECTIONS.map((id) => (
              <a
                key={id}
                href={`#section-${id}`}
                className={cn(
                  'rounded-full border border-border px-3 py-1 text-sm hover:bg-surface-muted',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  counts[id] > 0 && 'border-danger-foreground text-danger-foreground',
                )}
              >
                {t(`tabs.${id}`)}
                {counts[id] > 0 ? (
                  <span className="sr-only"> {t('tabs.errors', { count: counts[id] })}</span>
                ) : null}
              </a>
            ))}
          </nav>
          {PRODUCT_SECTIONS.map((id) => (
            <EditorSection key={id} id={id} title={t(`tabs.${id}`)} errors={counts[id]}>
              {sections[id]}
            </EditorSection>
          ))}
        </div>
        <div className="order-first lg:sticky lg:top-4 lg:order-none">
          <EditorSidebar
            product={product}
            status={values.status}
            {...(error('status') ? { statusError: error('status') } : {})}
            onStatus={(status: ProductStatus) => change({ status })}
            onPublish={() => void submit(undefined, { status: 'active' })}
            moment={saleMoment(baseline, timeZone, now)}
            now={now}
            origin={origin}
            stats={stats}
            pending={pending}
          />
        </div>
      </div>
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
