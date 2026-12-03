'use client';

import { PLATFORM_NAME_MAX_LENGTH } from '@openeduro/auth/rules';
import {
  CURRENCIES,
  LOCALES,
  OFFERS,
  ORIGINS,
  ROLE_OTHER_MAX_LENGTH,
  ROLES,
} from '@openeduro/organization/rules';
import { Checkbox, FormField, Input, RadioCards, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import type {
  AboutValues,
  LocaleValues,
  OnboardingFieldError,
  PlatformValues,
} from '../../../lib/onboarding-forms';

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
