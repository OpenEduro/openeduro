'use client';

import { PLATFORM_NAME_MAX_LENGTH } from '@openeduro/auth/rules';
import {
  CATALOGUE_HEADLINE_MAX_LENGTH,
  CATALOGUE_TAGLINE_MAX_LENGTH,
  LOCALES,
  isHexColor,
} from '@openeduro/organization/rules';
import type { Theme } from '@openeduro/theme-sdk/theme';
import { themeColors } from '@openeduro/theme-sdk/theme-css';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  Link,
  RadioCards,
  SaveBar,
  Select,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import type { LogoView } from '../../../../../../lib/media-forms';
import {
  brandSettingsErrors,
  type BrandSettingsErrors,
  type BrandSettingsValues,
} from '../../../../../../lib/onboarding-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { CoverField } from '../../../cover-field';
import { BrandStep, useOnboardingErrorText } from '../../../onboarding/steps';
import { saveBrandSettingsAction, type BrandSettingsNotice } from './actions';

/**
 * The form of mockup `SettingsBrand`. The logo and colour are the fields of onboarding's step "Marka": the logo is
 * saved as soon as it is uploaded, everything else with "Zapisz zmiany".
 */
export function BrandSettingsForm({
  saved,
  logo: savedLogo,
  photo,
  themes,
  address,
}: {
  saved: BrandSettingsValues;
  logo: LogoView | null;
  /** The catalogue's photo, saved at once like the logo. */
  photo: { fileId: string | null; mediaBase: string };
  themes: readonly Pick<Theme, 'id' | 'name' | 'colors'>[];
  address: string;
}) {
  const t = useTranslations('web.settings.brand');
  const tLanguages = useTranslations('web.onboarding.locale.languages');
  const tCounter = useTranslations('web.onboarding.platform');
  const errorText = useOnboardingErrorText();
  const ids = useId();
  const [values, setValues] = useState(saved);
  const [logo, setLogo] = useState(savedLogo);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<BrandSettingsErrors>({});
  const [notice, setNotice] = useState<BrandSettingsNotice>();
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  // An edit made while a save is on its way was not part of it.
  const changedRef = useRef(false);
  const colorSaved = saved.color !== '';
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors = { ...(submitted ? brandSettingsErrors(values, colorSaved) : {}), ...serverErrors };
  const nameError = errorText(errors.name);
  const headlineError = errorText(errors.headline);
  const taglineError = errorText(errors.tagline);
  const localeError = errorText(errors.locale);
  const typedColor = values.color.trim();
  const swatchColor = isHexColor(typedColor) ? typedColor : saved.color || null;

  function change(next: Partial<BrandSettingsValues>) {
    changedRef.current = true;
    setValues((current) => ({ ...current, ...next }));
    setServerErrors({});
    setDone(false);
  }

  function cancel() {
    // The values on their way become the saved ones; there is nothing to go back to yet.
    if (pendingRef.current) return;
    setValues(saved);
    setSubmitted(false);
    setServerErrors({});
    setNotice(undefined);
    setDone(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    setDone(false);
    if (Object.keys(brandSettingsErrors(values, colorSaved)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    changedRef.current = false;
    setPending(true);
    const result = await saveBrandSettingsAction(values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      setSubmitted(false);
      setDone(!changedRef.current);
    } else if (result && 'fields' in result) {
      setServerErrors(result.fields);
      focusFirstInvalid();
    } else {
      setNotice(result?.notice ?? 'unexpected');
    }
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
      <Card aria-labelledby={`${ids}-brand`}>
        <CardHeader>
          <CardTitle id={`${ids}-brand`}>{t('brand')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id="name"
            label={<RequiredLabel>{t('name')}</RequiredLabel>}
            hint={nameError ? undefined : t('nameHint')}
            error={nameError}
            aside={tCounter('counter', {
              count: values.name.trim().length,
              max: PLATFORM_NAME_MAX_LENGTH,
            })}
          >
            {(field) => (
              <Input
                {...field}
                required
                autoComplete="organization"
                value={values.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            )}
          </FormField>
          <BrandStep
            values={values}
            onChange={({ color }) => change({ color })}
            errors={errors}
            platformName={values.name}
            colorRequired={colorSaved}
            logo={logo}
            onLogoChange={setLogo}
          />
        </CardContent>
      </Card>
      <Card id="theme" aria-labelledby={`${ids}-theme`}>
        <CardHeader>
          <CardTitle id={`${ids}-theme`}>{t('theme')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t('themeHint')}</p>
          <RadioCards
            aria-labelledby={`${ids}-theme`}
            value={values.theme}
            onValueChange={(theme) => change({ theme })}
            className="md:grid-cols-3"
            options={themes.map((theme) => {
              const colors = themeColors(theme, swatchColor);
              return {
                value: theme.id,
                title: theme.name,
                description: (
                  <span className="flex flex-col gap-2">
                    {/* A self-hosted installation's own theme has only its name. */}
                    {t.has(`themes.${theme.id as 'default'}`) ? (
                      <span>{t(`themes.${theme.id as 'default'}`)}</span>
                    ) : null}
                    <span aria-hidden="true" className="flex gap-1">
                      {(['primary', 'background', 'surface', 'textPrimary'] as const).map(
                        (name) => (
                          <span
                            key={name}
                            data-theme-swatch={name}
                            className="size-5 rounded-full border border-control-border"
                            // The theme's own colours, not the panel's tokens.
                            style={{ backgroundColor: colors[name] }}
                          />
                        ),
                      )}
                    </span>
                  </span>
                ),
              };
            })}
          />
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-catalogue`}>
        <CardHeader>
          <CardTitle id={`${ids}-catalogue`}>{t('catalogue')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t('catalogueHint')}</p>
          <CoverField
            item={{ kind: 'catalogue' }}
            mediaBase={photo.mediaBase}
            initial={photo.fileId}
          />
          <FormField
            id="headline"
            label={t('headline')}
            aside={tCounter('counter', {
              count: values.headline.trim().length,
              max: CATALOGUE_HEADLINE_MAX_LENGTH,
            })}
            hint={headlineError ? undefined : t('headlineHint')}
            error={headlineError}
          >
            {(field) => (
              <Input
                {...field}
                autoComplete="off"
                value={values.headline}
                onChange={(event) => change({ headline: event.target.value })}
              />
            )}
          </FormField>
          <FormField
            id="tagline"
            label={t('tagline')}
            aside={tCounter('counter', {
              count: values.tagline.trim().length,
              max: CATALOGUE_TAGLINE_MAX_LENGTH,
            })}
            hint={taglineError ? undefined : t('taglineHint')}
            error={taglineError}
          >
            {(field) => (
              <Input
                {...field}
                autoComplete="off"
                value={values.tagline}
                onChange={(event) => change({ tagline: event.target.value })}
              />
            )}
          </FormField>
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-address`}>
        <CardHeader>
          <CardTitle id={`${ids}-address`}>{t('address')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-text-secondary">
            {t('addressText')}{' '}
            <Link href={address} className="font-medium break-all underline">
              {address.replace(/^https?:\/\//, '')}
            </Link>
          </p>
        </CardContent>
      </Card>
      <Card aria-labelledby={`${ids}-language`}>
        <CardHeader>
          <CardTitle id={`${ids}-language`}>{t('language')}</CardTitle>
        </CardHeader>
        <CardContent>
          <FormField
            id="locale"
            label={<RequiredLabel>{t('languageLabel')}</RequiredLabel>}
            hint={localeError ? undefined : t('languageHint')}
            error={localeError}
          >
            {(field) => (
              <Select
                {...field}
                required
                value={values.locale}
                onChange={(event) => change({ locale: event.target.value })}
              >
                {LOCALES.map((locale) => (
                  <option key={locale} value={locale}>
                    {tLanguages(locale)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('save')}
        extra={
          <>
            <span role="status" className="text-sm font-medium text-success-foreground">
              {done ? t('saved') : null}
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
