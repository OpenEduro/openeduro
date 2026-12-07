'use client';

import { DEFAULT_BRAND_COLOR, DEFAULT_TIME_ZONE } from '@openeduro/organization/rules';
import { Alert, Button, cn, Link, Progress, useFocusFirstInvalid } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  aboutErrors,
  aboutPayload,
  brandErrors,
  firstCourseErrors,
  localeErrors,
  platformErrors,
  sellerErrors,
  type AboutValues,
  type BrandValues,
  type FirstCourseValues,
  type LocaleValues,
  type OnboardingFieldError,
  type PlatformValues,
  type SellerValues,
} from '../../../../lib/onboarding-forms';
import type { LogoView } from '../../../../lib/media-forms';
import type { PaymentNotice } from '../../../../lib/payment-forms';
import { ConnectStripeForm, OnboardingPaymentsStep, type StripeStatusView } from '../payments-ui';
import {
  saveBrandStep,
  saveFirstCourse,
  saveLocale,
  savePlatform,
  saveSellerStep,
  type StepResult,
} from './actions';
import {
  AboutStep,
  BrandStep,
  FirstCourseCreated,
  FirstCourseStep,
  InvoiceStep,
  LocaleStep,
  PlatformStep,
} from './steps';

/**
 * The onboarding steps (ADR 0014). Payments joined with the payments module (PLAN 3), "Pierwszy kurs" with lesson
 * content (PLAN 2.3c, ADR 0031): it creates a draft course from the template or empty. Platform and language are
 * required before the panel opens; the optional ones become tasks in the dashboard's setup list when skipped.
 */
const STEPS = [
  { id: 'about', optional: true },
  { id: 'platform', optional: false },
  { id: 'brand', optional: true },
  { id: 'locale', optional: false },
  { id: 'invoice', optional: true },
  { id: 'payments', optional: true },
  { id: 'firstCourse', optional: true },
  { id: 'done', optional: false },
] as const;
type Step = (typeof STEPS)[number];
type StepId = Step['id'];
type FieldErrors = Partial<Record<string, OnboardingFieldError>>;

const INITIAL_ABOUT: AboutValues = {
  role: 'coach',
  roleOther: '',
  offers: ['courses', 'consultations'],
  origin: 'new',
};

/** A step's refusal that belongs to no field, shown above the step. */
type StepFailure = Extract<StepResult, { failure: string }>;

const INITIAL_FIRST_COURSE: FirstCourseValues = { start: 'video', title: '' };

const INITIAL_SELLER: SellerValues = {
  kind: 'sole_trader',
  name: '',
  taxId: '',
  vatStatus: '',
  street: '',
  postalCode: '',
  city: '',
};

export interface OnboardingWizardProps {
  /** "about" for a new creator; "locale" when the platform exists but its required settings do not. */
  start: 'about' | 'locale';
  /** One optional step on its own, opened from the dashboard's setup list; saving returns to the dashboard. */
  only?: 'brand' | 'invoice' | 'payments';
  domain: string;
  timeZones: readonly string[];
  platform: PlatformValues | null;
  about: AboutValues | null;
  brandColor: string | null;
  /** The platform's logo, uploaded at once in the brand step (PLAN 2.2). */
  logo: LogoView | null;
  seller: SellerValues | null;
  /** The platform's Stripe account (PLAN 3), once the platform exists. */
  payments: StripeStatusView;
  /** Why "Połącz Stripe" came back without Stripe's onboarding. */
  paymentNotice?: PaymentNotice | null;
}

/** The wizard's own "Połącz Stripe" form, outside its step form. */
const CONNECT_FORM = 'onboarding-connect-stripe';

function withoutField(errors: FieldErrors, field: string): FieldErrors {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field));
}

export function OnboardingWizard({
  start,
  only,
  domain,
  timeZones,
  platform,
  about,
  brandColor,
  logo: savedLogo,
  seller,
  payments,
  paymentNotice = null,
}: OnboardingWizardProps) {
  const t = useTranslations('web.onboarding');
  // The plan's course limit reads as on the new course form.
  const tNewCourse = useTranslations('web.courses.new');
  const steps: readonly Step[] = only ? STEPS.filter((step) => step.id === only) : STEPS;
  const [index, setIndex] = useState<number>(() =>
    Math.max(
      0,
      steps.findIndex((step) => step.id === (only ?? start)),
    ),
  );
  const [skipped, setSkipped] = useState<ReadonlySet<StepId>>(new Set());
  const [aboutValues, setAboutValues] = useState(about ?? INITIAL_ABOUT);
  // Answers count once the creator confirmed the step here, or saved them before; defaults are never sent.
  const [aboutAnswered, setAboutAnswered] = useState(about !== null);
  const [platformValues, setPlatformValues] = useState(platform ?? { name: '', address: '' });
  const [brandValues, setBrandValues] = useState<BrandValues>({
    color: brandColor ?? DEFAULT_BRAND_COLOR,
  });
  const [brandSaved, setBrandSaved] = useState(brandColor !== null);
  const [logo, setLogo] = useState(savedLogo);
  const [localeValues, setLocaleValues] = useState<LocaleValues>({
    locale: '',
    currency: '',
    timeZone: DEFAULT_TIME_ZONE,
  });
  const [sellerValues, setSellerValues] = useState(seller ?? INITIAL_SELLER);
  const [sellerSaved, setSellerSaved] = useState(seller !== null);
  const [firstCourseValues, setFirstCourseValues] = useState(INITIAL_FIRST_COURSE);
  // The course the "Pierwszy kurs" step created: sending the step again does not create another.
  const [firstCourseId, setFirstCourseId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<StepFailure | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(index);

  const step = steps[index] ?? steps[0] ?? STEPS[0];
  const savedSteps = new Set<StepId>([
    ...(aboutAnswered ? (['about'] as const) : []),
    ...(brandSaved ? (['brand'] as const) : []),
    ...(sellerSaved ? (['invoice'] as const) : []),
    ...(payments.state === 'connected' ? (['payments'] as const) : []),
    ...(firstCourseId ? (['firstCourse'] as const) : []),
  ]);
  const total = only ? 1 : steps.length - 1;

  // A new step puts the focus on its heading, so screen readers announce where the user is.
  useEffect(() => {
    if (shownStep.current === index) return;
    shownStep.current = index;
    headingRef.current?.focus();
  }, [index]);

  const validate = (): FieldErrors => {
    if (step.id === 'about') return aboutErrors(aboutValues);
    if (step.id === 'platform') return platformErrors(platformValues);
    if (step.id === 'brand') return brandErrors(brandValues);
    if (step.id === 'locale') return localeErrors(localeValues);
    if (step.id === 'invoice') return sellerErrors(sellerValues);
    if (step.id === 'firstCourse') return firstCourseErrors(firstCourseValues);
    return {};
  };
  const errors: FieldErrors = { ...(submitted ? validate() : {}), ...serverErrors };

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
    if (step.id === 'brand') return saveBrandStep(brandValues);
    if (step.id === 'locale') return saveLocale(localeValues);
    if (step.id === 'invoice') return saveSellerStep(sellerValues);
    if (step.id === 'firstCourse') return createFirstCourse();
    return { ok: true };
  }

  async function createFirstCourse(): Promise<StepResult> {
    if (firstCourseId) return { ok: true };
    const result = await saveFirstCourse(firstCourseValues);
    if (!result.ok) return result;
    setFirstCourseId(result.courseId);
    return { ok: true };
  }

  function saved() {
    if (step.id === 'about') setAboutAnswered(true);
    if (step.id === 'brand') setBrandSaved(true);
    if (step.id === 'invoice') setSellerSaved(true);
    setSkipped((current) => new Set([...current].filter((id) => id !== step.id)));
  }

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    if (Object.keys(validate()).length > 0) {
      setSubmitted(true);
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setFailure(null);
    let leaving = false;
    try {
      const result = await save();
      if (result.ok) {
        saved();
        if (only) {
          leaving = true;
          window.location.assign('/admin');
        } else {
          goTo(index + 1);
        }
      } else if ('fields' in result) {
        setSubmitted(true);
        setServerErrors(result.fields);
        focusFirstInvalid();
      } else {
        setFailure(result);
      }
    } catch {
      setFailure({ ok: false, failure: 'unexpected' });
    } finally {
      // Leaving for the dashboard keeps the form busy, so it cannot be sent twice.
      if (!leaving) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  }

  function skip() {
    setSkipped((current) => new Set([...current, step.id]));
    goTo(index + 1);
  }

  const form = (
    <form
      ref={formRef}
      noValidate
      onSubmit={next}
      aria-busy={pending || undefined}
      // Mockups Onboarding1–8: each step is a card, 600px at most.
      className={cn(
        'flex w-full max-w-150 min-w-0 flex-col gap-6 rounded-xl border border-border bg-surface p-5 sm:p-8',
        only ? 'mx-auto' : 'max-lg:mx-auto',
      )}
    >
      <div className="flex flex-col gap-1">
        {only ? null : (
          <p className="text-sm text-text-secondary">
            {step.id === 'done' ? t('finished') : t('stepCount', { current: index + 1, total })}
          </p>
        )}
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold text-balance outline-none"
        >
          {t(`steps.${step.id}.title`)}
        </h1>
        {step.id === 'done' ? null : (
          <p className="text-pretty text-text-secondary">{t(`steps.${step.id}.description`)}</p>
        )}
      </div>
      {failure?.failure === 'blocked' ? (
        <Alert tone="error">
          {t('blocked.title')}. {t('blocked.description')}
        </Alert>
      ) : null}
      {failure?.failure === 'courseLimit' ? (
        <Alert tone="error">
          <strong>{tNewCourse('limit', { used: failure.used, limit: failure.limit })}</strong>{' '}
          {tNewCourse('limitDescription')}
        </Alert>
      ) : null}
      {failure?.failure === 'unexpected' ? (
        <Alert tone="error">{t('errors.unexpected')}</Alert>
      ) : null}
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
      {step.id === 'brand' ? (
        <BrandStep
          values={brandValues}
          onChange={change(setBrandValues)}
          errors={errors}
          platformName={platformValues.name.trim()}
          logo={logo}
          onLogoChange={setLogo}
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
      {step.id === 'invoice' ? (
        <InvoiceStep values={sellerValues} onChange={change(setSellerValues)} errors={errors} />
      ) : null}
      {step.id === 'payments' ? (
        <OnboardingPaymentsStep view={payments} notice={paymentNotice} connectForm={CONNECT_FORM} />
      ) : null}
      {step.id === 'firstCourse' && firstCourseId ? (
        <FirstCourseCreated title={firstCourseValues.title.trim()} courseId={firstCourseId} />
      ) : null}
      {step.id === 'firstCourse' && !firstCourseId ? (
        <FirstCourseStep
          values={firstCourseValues}
          onChange={change(setFirstCourseValues)}
          errors={errors}
        />
      ) : null}
      {step.id === 'done' ? (
        <Done
          name={platformValues.name.trim()}
          address={`${platformValues.address}.${domain}`}
          tasks={[
            { id: 'brand', done: brandSaved },
            { id: 'invoiceData', done: sellerSaved },
            { id: 'payments', done: payments.state === 'connected' },
            { id: 'firstCourse', done: firstCourseId !== null },
          ]}
          courseId={firstCourseId}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          {only ? (
            <Button asChild variant="ghost">
              <Link href="/admin">{t('cancel')}</Link>
            </Button>
          ) : index > 0 ? (
            <Button variant="ghost" onClick={() => goTo(index - 1)}>
              {t('back')}
            </Button>
          ) : null}
          <span className="flex-1" />
          {/* A course the step created is not skipped any more: "Dalej" goes on. */}
          {step.optional && !only && !(step.id === 'firstCourse' && firstCourseId) ? (
            <Button variant="outline" onClick={skip}>
              {t('skip')}
            </Button>
          ) : null}
          <Button type="submit" aria-disabled={pending || undefined}>
            {only
              ? step.id === 'payments'
                ? t('next')
                : t('save')
              : index === total - 1
                ? t('finish')
                : t('next')}
          </Button>
        </div>
      )}
    </form>
  );
  const connectForm = <ConnectStripeForm id={CONNECT_FORM} from="onboarding" />;

  if (only) {
    return (
      <>
        {form}
        {connectForm}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-8">
      {connectForm}
      <Progress aria-label={t('progress')} value={Math.round((index / total) * 100)} />
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-center">
        {/* Below lg the step list sits above the card, as wide as the card, both centred. */}
        <nav
          aria-label={t('stepsNav')}
          className="w-full max-w-150 max-lg:mx-auto lg:w-60 lg:shrink-0"
        >
          <ol className="flex flex-col gap-1">
            {steps.map((item, position) => (
              <StepItem
                key={item.id}
                step={item}
                number={position + 1}
                current={position === index}
                // An optional step counts as done only once its data is saved (also when the wizard resumed
                // past it); otherwise it reads as skipped.
                done={position < index && (!item.optional || savedSteps.has(item.id))}
                skipped={position < index && item.optional && !savedSteps.has(item.id)}
              />
            ))}
          </ol>
        </nav>
        {form}
      </div>
    </div>
  );
}

function StepItem({
  step,
  number,
  current,
  done,
  skipped,
}: {
  step: Step;
  number: number;
  current: boolean;
  done: boolean;
  skipped: boolean;
}) {
  const t = useTranslations('web.onboarding');
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className={cn(
        'flex items-center gap-3 rounded-lg px-3 py-2 text-sm',
        current ? 'bg-accent font-semibold text-accent-foreground' : 'text-text-secondary',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          current
            ? 'bg-primary text-primary-foreground'
            : skipped
              ? 'bg-warning-background text-warning-foreground'
              : done
                ? 'bg-success-background text-success-foreground'
                : 'bg-surface-muted text-text-secondary',
        )}
      >
        {skipped ? '–' : done ? '✓' : number}
      </span>
      <span className="flex flex-col">
        {t(`steps.${step.id}.title`)}
        {skipped ? (
          <span className="text-xs font-normal">{t('skipped')}</span>
        ) : done ? (
          <span className="sr-only">{t('completed')}</span>
        ) : step.optional && !current ? (
          <span className="text-xs font-normal">{t('optional')}</span>
        ) : null}
      </span>
    </li>
  );
}

/**
 * "Gotowe": the platform's address, the "Pierwsze kroki" waiting on the dashboard when something was skipped, and
 * "Otwórz kurs" when the "Pierwszy kurs" step created one.
 */
function Done({
  name,
  address,
  tasks,
  courseId,
}: {
  name: string;
  address: string;
  tasks: { id: 'brand' | 'invoiceData' | 'payments' | 'firstCourse'; done: boolean }[];
  courseId: string | null;
}) {
  const t = useTranslations('web.onboarding');
  const tTasks = useTranslations('web.setup');
  const pending = tasks.some((task) => !task.done);
  return (
    <div className="flex flex-col items-start gap-4">
      <h2 className="text-lg font-semibold">
        <span aria-hidden="true">✓ </span>
        {t('done.ready', { name })}
      </h2>
      <p className="text-text-secondary">{t('done.address', { address })}</p>
      {pending ? (
        <div className="flex flex-col gap-2">
          <p className="font-medium">{t('done.firstSteps')}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {tasks.map((task) => (
              <li key={task.id} className="flex items-center gap-2">
                <span aria-hidden="true">{task.done ? '✓' : '○'}</span>
                {tTasks(`tasks.${task.id}.title`)}
                <span className="sr-only">{task.done ? tTasks('done') : tTasks('todo')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/admin">{t('done.dashboard')}</Link>
        </Button>
        {courseId ? (
          <Button asChild variant="outline">
            <Link href={`/admin/courses/${courseId}`}>{t('done.openCourse')}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
