'use client';

import { DEFAULT_TIME_ZONE } from '@openeduro/organization/rules';
import { Alert, Button, cn, ErrorSummary, Link, Progress } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  aboutErrors,
  aboutPayload,
  localeErrors,
  platformErrors,
  type AboutValues,
  type LocaleValues,
  type OnboardingFieldError,
  type PlatformValues,
} from '../../../lib/onboarding-forms';
import { saveLocale, savePlatform, type StepResult } from './actions';
import { AboutStep, LocaleStep, PlatformStep, useOnboardingErrorText } from './steps';

/**
 * The onboarding steps of 1.6a (ADR 0014). Brand and invoice data join in 1.6b; payments and the first course come
 * with their modules. Only "about" can be skipped; the others are needed before the panel opens.
 */
const STEPS = [
  { id: 'about', optional: true },
  { id: 'platform', optional: false },
  { id: 'locale', optional: false },
  { id: 'done', optional: false },
] as const;
type StepId = (typeof STEPS)[number]['id'];
type FieldErrors = Partial<Record<string, OnboardingFieldError>>;

const INITIAL_ABOUT: AboutValues = {
  role: 'coach',
  roleOther: '',
  offers: ['courses', 'consultations'],
  origin: 'new',
};

export interface OnboardingWizardProps {
  /** "about" for a new creator; "locale" when the platform exists but its required settings do not. */
  start: 'about' | 'locale';
  domain: string;
  timeZones: readonly string[];
  platform: PlatformValues | null;
  about: AboutValues | null;
}

function withoutField(errors: FieldErrors, field: string): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
}

export function OnboardingWizard({
  start,
  domain,
  timeZones,
  platform,
  about,
}: OnboardingWizardProps) {
  const t = useTranslations('web.onboarding');
  const errorText = useOnboardingErrorText();
  const [index, setIndex] = useState<number>(STEPS.findIndex((step) => step.id === start));
  const [skipped, setSkipped] = useState<ReadonlySet<StepId>>(new Set());
  const [aboutValues, setAboutValues] = useState(about ?? INITIAL_ABOUT);
  // Answers count once the creator confirmed the step here, or saved them before; defaults are never sent.
  const [aboutAnswered, setAboutAnswered] = useState(about !== null);
  const [platformValues, setPlatformValues] = useState(platform ?? { name: '', address: '' });
  const [localeValues, setLocaleValues] = useState<LocaleValues>({
    locale: '',
    currency: '',
    timeZone: DEFAULT_TIME_ZONE,
  });
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<'blocked' | 'unexpected' | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [summaryFocus, setSummaryFocus] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(index);

  const step = STEPS[index] ?? STEPS[0];
  const total = STEPS.length - 1;

  // A new step puts the focus on its heading, so screen readers announce where the user is.
  useEffect(() => {
    if (shownStep.current === index) return;
    shownStep.current = index;
    headingRef.current?.focus();
  }, [index]);

  const validate = (): FieldErrors => {
    if (step.id === 'about') return aboutErrors(aboutValues);
    if (step.id === 'platform') return platformErrors(platformValues);
    if (step.id === 'locale') return localeErrors(localeValues);
    return {};
  };
  const errors: FieldErrors = { ...(submitted ? validate() : {}), ...serverErrors };
  const errorList = Object.entries(errors).flatMap(([fieldId, error]) => {
    const message = errorText(error);
    return message ? [{ fieldId, message }] : [];
  });

  const change =
    <V,>(set: (values: V) => void) =>
    (values: V, field: string) => {
      set(values);
      setServerErrors((current) => withoutField(current, field));
    };

  function goTo(next: number) {
    setIndex(next);
    setSubmitted(false);
    setServerErrors({});
    setFailure(null);
  }

  async function save(): Promise<StepResult> {
    if (step.id === 'platform') {
      return savePlatform(
        platformValues,
        aboutPayload({
          values: aboutValues,
          answered: aboutAnswered,
          skipped: skipped.has('about'),
        }),
      );
    }
    if (step.id === 'locale') return saveLocale(localeValues);
    return { ok: true };
  }

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    if (Object.keys(validate()).length > 0) {
      setSubmitted(true);
      setSummaryFocus((count) => count + 1);
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure(null);
    try {
      const result = await save();
      if (result.ok) {
        if (step.id === 'about') setAboutAnswered(true);
        setSkipped((current) => new Set([...current].filter((id) => id !== step.id)));
        goTo(index + 1);
      } else if ('fields' in result) {
        setSubmitted(true);
        setServerErrors(result.fields);
        setSummaryFocus((count) => count + 1);
      } else {
        setFailure(result.failure);
      }
    } catch {
      setFailure('unexpected');
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function skip() {
    setSkipped((current) => new Set([...current, step.id]));
    goTo(index + 1);
  }

  return (
    <div className="flex flex-col gap-8">
      <Progress aria-label={t('progress')} value={Math.round((index / total) * 100)} />
      <div className="grid gap-8 lg:grid-cols-[15rem_1fr]">
        <nav aria-label={t('stepsNav')}>
          <ol className="flex flex-col gap-1">
            {STEPS.map((item, position) => {
              const done = position < index;
              const wasSkipped = done && skipped.has(item.id);
              const current = position === index;
              return (
                <li
                  key={item.id}
                  aria-current={current ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm',
                    current
                      ? 'bg-accent font-semibold text-accent-foreground'
                      : 'text-text-secondary',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      current
                        ? 'bg-primary text-primary-foreground'
                        : wasSkipped
                          ? 'bg-warning-background text-warning-foreground'
                          : done
                            ? 'bg-success-background text-success-foreground'
                            : 'bg-surface-muted text-text-secondary',
                    )}
                  >
                    {wasSkipped ? '–' : done ? '✓' : position + 1}
                  </span>
                  <span className="flex flex-col">
                    {t(`steps.${item.id}.title`)}
                    {wasSkipped ? (
                      <span className="text-xs font-normal">{t('skipped')}</span>
                    ) : done ? (
                      <span className="sr-only">{t('completed')}</span>
                    ) : item.optional && !current ? (
                      <span className="text-xs font-normal">{t('optional')}</span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>
        <form
          noValidate
          onSubmit={next}
          aria-busy={pending || undefined}
          className="flex max-w-2xl flex-col gap-6"
        >
          <div className="flex flex-col gap-1">
            <p className="text-sm text-text-secondary">
              {step.id === 'done' ? t('finished') : t('stepCount', { current: index + 1, total })}
            </p>
            <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
              {t(`steps.${step.id}.title`)}
            </h1>
            {step.id === 'done' ? null : (
              <p className="text-text-secondary">{t(`steps.${step.id}.description`)}</p>
            )}
          </div>
          {submitted ? (
            <ErrorSummary
              title={t('summary', { count: errorList.length })}
              errors={errorList}
              focusKey={summaryFocus}
            />
          ) : null}
          {failure === 'blocked' ? (
            <Alert tone="error">
              {t('blocked.title')}. {t('blocked.description')}
            </Alert>
          ) : null}
          {failure === 'unexpected' ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
          {step.id === 'about' ? (
            <AboutStep values={aboutValues} onChange={change(setAboutValues)} errors={errors} />
          ) : null}
          {step.id === 'platform' ? (
            <PlatformStep
              values={platformValues}
              onChange={change(setPlatformValues)}
              errors={errors}
              domain={domain}
            />
          ) : null}
          {step.id === 'locale' ? (
            <LocaleStep
              values={localeValues}
              onChange={change(setLocaleValues)}
              errors={errors}
              timeZones={timeZones}
            />
          ) : null}
          {step.id === 'done' ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-border p-6">
              <h2 className="text-lg font-semibold">
                <span aria-hidden="true">✓ </span>
                {t('done.ready', { name: platformValues.name.trim() })}
              </h2>
              <p className="text-text-secondary">
                {t('done.address', { address: `${platformValues.address}.${domain}` })}
              </p>
              <Button asChild>
                <Link href="/admin">{t('done.dashboard')}</Link>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              {index > 0 ? (
                <Button variant="ghost" onClick={() => goTo(index - 1)}>
                  {t('back')}
                </Button>
              ) : null}
              <span className="flex-1" />
              {step.optional ? (
                <Button variant="outline" onClick={skip}>
                  {t('skip')}
                </Button>
              ) : null}
              <Button type="submit" aria-disabled={pending || undefined}>
                {index === total - 1 ? t('finish') : t('next')}
              </Button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
