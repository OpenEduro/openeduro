'use client';

import { PLATFORM_NAME_MAX_LENGTH } from '@openeduro/auth/rules';
import { COURSE_TITLE_MAX_LENGTH, FIRST_COURSE_STARTS } from '@openeduro/courses/rules';
import {
  BRAND_SWATCHES,
  CURRENCIES,
  LOCALES,
  MIN_BRAND_CONTRAST,
  OFFERS,
  ORIGINS,
  ROLE_OTHER_MAX_LENGTH,
  ROLES,
  SELLER_KINDS,
  SELLER_NAME_MAX_LENGTH,
  VAT_STATUSES,
  contrastWithWhite,
  isHexColor,
} from '@openeduro/organization/rules';
import { Button, cn, Checkbox, FormField, Input, Link, RadioCards, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import {
  shownContrast,
  type AboutValues,
  type BrandValues,
  type FirstCourseValues,
  type LocaleValues,
  type OnboardingFieldError,
  type PlatformValues,
  type SellerValues,
} from '../../../../lib/onboarding-forms';
import type { LogoView } from '../../../../lib/media-forms';
import { LogoField } from './logo-field';

// The fields of each onboarding step (mockups Onboarding1–8). Element ids are the field names, so the error
// summary and the wizard can move the focus to them.

type FieldErrors = Partial<Record<string, OnboardingFieldError>>;

interface StepProps<V> {
  values: V;
  onChange: (values: V, field: string) => void;
  errors: FieldErrors;
}

export function useOnboardingErrorText(): (
  error: OnboardingFieldError | undefined,
) => string | undefined {
  const t = useTranslations('web.onboarding.errors');
  return (error) => (error ? t(error.key, error.values) : undefined);
}

/** A label with the mockups' red asterisk; the control itself carries `required`. */
function Required({ children }: { children: ReactNode }) {
  return (
    <>
      {children}{' '}
      <span aria-hidden="true" className="text-danger-foreground">
        *
      </span>
    </>
  );
}

const legendClasses = 'mb-2 text-sm font-medium text-text-primary';

export function AboutStep({ values, onChange, errors }: StepProps<AboutValues>) {
  const t = useTranslations('web.onboarding.about');
  const errorText = useOnboardingErrorText();
  const ids = useId();
  const offersError = errorText(errors.offers);
  const toggleOffer = (offer: string, checked: boolean) =>
    onChange(
      {
        ...values,
        offers: checked
          ? [...values.offers, offer]
          : values.offers.filter((item) => item !== offer),
      },
      'offers',
    );
  return (
    <>
      <fieldset>
        <legend id={`${ids}-role`} className={legendClasses}>
          {t('role')}
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-role`}
          value={values.role}
          onValueChange={(role) => onChange({ ...values, role }, 'role')}
          options={ROLES.map((role) => ({ value: role, title: t(`roles.${role}`) }))}
          className="sm:grid-cols-2"
        />
      </fieldset>
      {values.role === 'other' ? (
        <FormField
          id="roleOther"
          label={<Required>{t('roleOther')}</Required>}
          aside={`${values.roleOther.trim().length}/${ROLE_OTHER_MAX_LENGTH}`}
          error={errorText(errors.roleOther)}
        >
          {(field) => (
            <Input
              {...field}
              required
              value={values.roleOther}
              onChange={(event) =>
                onChange({ ...values, roleOther: event.target.value }, 'roleOther')
              }
            />
          )}
        </FormField>
      ) : null}
      <fieldset aria-describedby={offersError ? `${ids}-offers-error` : `${ids}-offers-hint`}>
        <legend className={legendClasses}>
          <Required>{t('offers')}</Required>
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {OFFERS.map((offer, index) => {
            // The first box carries the field id, so the error summary can focus the group.
            const id = index === 0 ? 'offers' : `offers-${offer}`;
            return (
              <div key={offer} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={values.offers.includes(offer)}
                  onCheckedChange={(state) => toggleOffer(offer, state === true)}
                  aria-invalid={offersError ? true : undefined}
                  aria-describedby={offersError ? `${ids}-offers-error` : undefined}
                />
                <label htmlFor={id} className="text-sm">
                  {t(`offerOptions.${offer}`)}
                </label>
              </div>
            );
          })}
        </div>
        {offersError ? (
          <p id={`${ids}-offers-error`} className="mt-2 text-sm text-danger-foreground">
            {offersError}
          </p>
        ) : (
          <p id={`${ids}-offers-hint`} className="mt-2 text-sm text-text-secondary">
            {t('offersHint')}
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend id={`${ids}-origin`} className={legendClasses}>
          {t('origin')}
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-origin`}
          value={values.origin}
          onValueChange={(origin) => onChange({ ...values, origin }, 'origin')}
          options={ORIGINS.map((origin) => ({ value: origin, title: t(`origins.${origin}`) }))}
          className="sm:grid-cols-2"
        />
      </fieldset>
    </>
  );
}

export function PlatformStep({
  values,
  onChange,
  errors,
  domain,
}: StepProps<PlatformValues> & { domain: string }) {
  const t = useTranslations('web.onboarding.platform');
  const errorText = useOnboardingErrorText();
  const nameError = errorText(errors.name);
  const addressError = errorText(errors.address);
  return (
    <>
      <FormField
        id="name"
        label={<Required>{t('name')}</Required>}
        aside={t('counter', { count: values.name.trim().length, max: PLATFORM_NAME_MAX_LENGTH })}
        hint={nameError ? undefined : t('nameHint')}
        error={nameError}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="organization"
            placeholder={t('namePlaceholder')}
            value={values.name}
            onChange={(event) => onChange({ ...values, name: event.target.value }, 'name')}
          />
        )}
      </FormField>
      <FormField
        id="address"
        label={<Required>{t('address')}</Required>}
        hint={addressError ? undefined : t('addressHint')}
        error={addressError}
      >
        {(field) => (
          <div className="flex items-center gap-2">
            <Input
              {...field}
              required
              autoComplete="off"
              spellCheck={false}
              placeholder={t('addressPlaceholder')}
              value={values.address}
              onChange={(event) =>
                onChange({ ...values, address: event.target.value.toLowerCase() }, 'address')
              }
              className="max-w-xs"
            />
            <span className="text-sm text-text-secondary">{`.${domain}`}</span>
          </div>
        )}
      </FormField>
    </>
  );
}

export function LocaleStep({
  values,
  onChange,
  errors,
  timeZones,
}: StepProps<LocaleValues> & { timeZones: readonly string[] }) {
  const t = useTranslations('web.onboarding.locale');
  const errorText = useOnboardingErrorText();
  const localeError = errorText(errors.locale);
  const timeZoneError = errorText(errors.timeZone);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="locale"
          label={<Required>{t('language')}</Required>}
          hint={localeError ? undefined : t('languageHint')}
          error={localeError}
        >
          {(field) => (
            <Select
              {...field}
              required
              value={values.locale}
              onChange={(event) => onChange({ ...values, locale: event.target.value }, 'locale')}
            >
              <option value="">{t('choose')}</option>
              {LOCALES.map((locale) => (
                <option key={locale} value={locale}>
                  {t(`languages.${locale}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField
          id="currency"
          label={<Required>{t('currency')}</Required>}
          error={errorText(errors.currency)}
        >
          {(field) => (
            <Select
              {...field}
              required
              value={values.currency}
              onChange={(event) =>
                onChange({ ...values, currency: event.target.value }, 'currency')
              }
            >
              <option value="">{t('choose')}</option>
              {CURRENCIES.map((currency) => (
                <option key={currency} value={currency}>
                  {t(`currencies.${currency}`)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </div>
      <FormField
        id="timeZone"
        label={<Required>{t('timeZone')}</Required>}
        hint={timeZoneError ? undefined : t('timeZoneHint')}
        error={timeZoneError}
      >
        {(field) => (
          <Select
            {...field}
            required
            value={values.timeZone}
            onChange={(event) => onChange({ ...values, timeZone: event.target.value }, 'timeZone')}
          >
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </Select>
        )}
      </FormField>
    </>
  );
}

const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export function BrandStep({
  values,
  onChange,
  errors,
  platformName,
  logo,
  onLogoChange,
  colorRequired = true,
}: StepProps<BrandValues> & {
  /** The settings let a platform that never chose a colour stay without one. */
  colorRequired?: boolean;
  platformName: string;
  logo: LogoView | null;
  onLogoChange: (logo: LogoView | null) => void;
}) {
  const t = useTranslations('web.onboarding.brand');
  const errorText = useOnboardingErrorText();
  const ids = useId();
  const color = values.color.trim().toUpperCase();
  const valid = isHexColor(color);
  const colorError = errorText(errors.color);
  return (
    <>
      <LogoField logo={logo} onChange={onLogoChange} />
      <fieldset>
        <legend id={`${ids}-swatches`} className={legendClasses}>
          {t('swatches')}
        </legend>
        <div className="flex flex-wrap gap-3">
          {BRAND_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={t('swatch', { color: swatch })}
              aria-pressed={color === swatch}
              onClick={() => onChange({ color: swatch }, 'color')}
              // The creator's palette: the colours are data shown as they are, not theme colours.
              style={{ backgroundColor: swatch }}
              className={cn(
                'size-9 rounded-full border border-border aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2',
                focusRing,
              )}
            />
          ))}
        </div>
      </fieldset>
      <FormField
        id="color"
        label={colorRequired ? <Required>{t('color')}</Required> : t('color')}
        hint={colorError ? undefined : t('colorHint')}
        error={colorError}
      >
        {(field) => (
          <Input
            {...field}
            required={colorRequired}
            spellCheck={false}
            autoComplete="off"
            placeholder={t('colorPlaceholder')}
            value={values.color}
            onChange={(event) => onChange({ color: event.target.value }, 'color')}
            className="max-w-40 font-mono"
          />
        )}
      </FormField>
      <p aria-live="polite" className="text-sm text-text-secondary">
        {valid
          ? t('contrast', {
              ratio: shownContrast(color),
              enough: String(contrastWithWhite(color) >= MIN_BRAND_CONTRAST),
            })
          : t('contrastUnknown')}
      </p>
      <section
        aria-label={t('preview')}
        className="flex flex-col items-start gap-3 rounded-lg border border-border p-5"
      >
        <span className="flex items-center gap-2.5">
          {logo ? (
            <img
              src={logo.url}
              alt={t('logoAlt', { name: platformName })}
              className="size-7 rounded-md object-contain"
            />
          ) : null}
          <strong>{platformName}</strong>
        </span>
        <p className="text-sm text-text-secondary">{t('previewText')}</p>
        <span
          // White text on the brand colour is exactly what the contrast check measures.
          style={valid ? { backgroundColor: color, color: '#FFFFFF' } : undefined}
          className={cn(
            'inline-flex h-10 items-center rounded-md px-4 text-sm font-medium',
            !valid && 'bg-primary text-primary-foreground',
          )}
        >
          {t('previewButton')}
        </span>
      </section>
    </>
  );
}

export function InvoiceStep({ values, onChange, errors }: StepProps<SellerValues>) {
  const t = useTranslations('web.onboarding.invoice');
  const errorText = useOnboardingErrorText();
  const ids = useId();
  const isPrivate = values.kind === 'private';
  const set = (field: keyof SellerValues) => (value: string) =>
    onChange({ ...values, [field]: value }, field);
  const taxIdError = errorText(errors.taxId);
  return (
    <>
      <fieldset>
        <legend id={`${ids}-kind`} className={legendClasses}>
          <Required>{t('kind')}</Required>
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-kind`}
          value={values.kind}
          onValueChange={set('kind')}
          options={SELLER_KINDS.map((kind) => ({ value: kind, title: t(`kinds.${kind}`) }))}
          className="sm:grid-cols-3"
        />
      </fieldset>
      {isPrivate ? (
        <p role="note" className="rounded-lg bg-info-background p-4 text-sm text-info-foreground">
          {t('privateNote')}
        </p>
      ) : null}
      <FormField
        id="name"
        label={<Required>{isPrivate ? t('personName') : t('name')}</Required>}
        aside={t('counter', { count: values.name.trim().length, max: SELLER_NAME_MAX_LENGTH })}
        error={errorText(errors.name)}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete={isPrivate ? 'name' : 'organization'}
            value={values.name}
            onChange={(event) => set('name')(event.target.value)}
          />
        )}
      </FormField>
      {isPrivate ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="taxId"
            label={<Required>{t('taxId')}</Required>}
            hint={taxIdError ? undefined : t('taxIdHint')}
            error={taxIdError}
          >
            {(field) => (
              <Input
                {...field}
                required
                inputMode="numeric"
                autoComplete="off"
                className="font-mono tabular-nums"
                value={values.taxId}
                onChange={(event) => set('taxId')(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="vatStatus"
            label={<Required>{t('vatStatus')}</Required>}
            error={errorText(errors.vatStatus)}
          >
            {(field) => (
              <Select
                {...field}
                required
                value={values.vatStatus}
                onChange={(event) => set('vatStatus')(event.target.value)}
              >
                <option value="">{t('choose')}</option>
                {VAT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`vatStatuses.${status}`)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </div>
      )}
      {!isPrivate && values.vatStatus === 'exempt' ? (
        <p role="note" className="rounded-lg bg-info-background p-4 text-sm text-info-foreground">
          {t('exemptNote')}
        </p>
      ) : null}
      <FormField
        id="street"
        label={<Required>{t('street')}</Required>}
        error={errorText(errors.street)}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="street-address"
            value={values.street}
            onChange={(event) => set('street')(event.target.value)}
          />
        )}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <FormField
          id="postalCode"
          label={<Required>{t('postalCode')}</Required>}
          error={errorText(errors.postalCode)}
        >
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="postal-code"
              placeholder={t('postalCodePlaceholder')}
              value={values.postalCode}
              onChange={(event) => set('postalCode')(event.target.value)}
            />
          )}
        </FormField>
        <FormField
          id="city"
          label={<Required>{t('city')}</Required>}
          error={errorText(errors.city)}
        >
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="address-level2"
              value={values.city}
              onChange={(event) => set('city')(event.target.value)}
            />
          )}
        </FormField>
      </div>
    </>
  );
}

/**
 * "Pierwszy kurs" (mockup Onboarding7, PLAN 2.3c): the "Kurs wideo" template or an empty course, and its name. The
 * course is created as a draft when the step is sent; its address comes from the name.
 */
export function FirstCourseStep({ values, onChange, errors }: StepProps<FirstCourseValues>) {
  const t = useTranslations('web.onboarding.firstCourse');
  const errorText = useOnboardingErrorText();
  const ids = useId();
  const titleError = errorText(errors.title);
  return (
    <>
      <fieldset>
        <legend id={`${ids}-start`} className={legendClasses}>
          <Required>{t('start')}</Required>
        </legend>
        <RadioCards
          aria-labelledby={`${ids}-start`}
          value={values.start}
          onValueChange={(start) => onChange({ ...values, start }, 'start')}
          options={FIRST_COURSE_STARTS.map((start) => ({
            value: start,
            title: t(`starts.${start}.title`),
            description: t(`starts.${start}.description`),
          }))}
          className="sm:grid-cols-3"
        />
      </fieldset>
      <FormField
        id="title"
        label={<Required>{t('name')}</Required>}
        aside={t('counter', { count: values.title.trim().length, max: COURSE_TITLE_MAX_LENGTH })}
        hint={titleError ? undefined : t('nameHint')}
        error={titleError}
      >
        {(field) => (
          <Input
            {...field}
            required
            autoComplete="off"
            placeholder={t('namePlaceholder')}
            value={values.title}
            onChange={(event) => onChange({ ...values, title: event.target.value }, 'title')}
          />
        )}
      </FormField>
    </>
  );
}

/**
 * "Pierwszy kurs" once the step created the course (going back to it): the course as it is, to open, as sending the
 * step again creates nothing and changes nothing.
 */
export function FirstCourseCreated({ title, courseId }: { title: string; courseId: string }) {
  const t = useTranslations('web.onboarding');
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p className="text-sm text-text-secondary">{t('firstCourse.created')}</p>
      <p className="font-medium text-pretty break-words">{title}</p>
      <Button asChild variant="outline" className="self-start">
        <Link href={`/admin/courses/${courseId}`}>{t('done.openCourse')}</Link>
      </Button>
    </div>
  );
}
