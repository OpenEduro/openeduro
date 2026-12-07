'use client';

import { COURSE_ACCESSES, COURSE_CURRENCIES, COURSE_VISIBILITIES } from '@openeduro/courses/rules';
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
import {
  courseAddressPreview,
  courseSettingsErrors,
  type CourseNotice,
  type CourseSettingsValues,
  type FieldErrors,
} from '../../../../../../../lib/course-forms';
import { coursePriceErrors, type CoursePriceValues } from '../../../../../../../lib/price-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { saveCourseSettingsAction } from '../../actions';
import { useCourseErrorText, withoutField } from '../../form-errors';

type Settings = CourseSettingsValues & CoursePriceValues;

const settingsErrors = (values: Settings): FieldErrors => ({
  ...courseSettingsErrors(values),
  ...coursePriceErrors(values),
});

/** Fields whose server refusal goes once the creator changes them. */
const SERVER_FIELDS = ['slug', 'prerequisiteCourseId'] as const;

/**
 * The form of mockup `CourseSettings`: the address and the visibility (PLAN 2.1), the price (PLAN 3) and the access
 * (PLAN 2.3a), saved from the sticky bar.
 */
export function CourseSettingsForm({
  courseId,
  initial,
  otherCourses,
  platformHost,
}: {
  courseId: string;
  initial: Settings;
  /** The platform's other courses, which this one may require first. */
  otherCourses: readonly { id: string; title: string }[];
  platformHost: string;
}) {
  const t = useTranslations('web.courses.settings');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const ids = useId();
  const [baseline, setBaseline] = useState(initial);
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const errors: FieldErrors = {
    ...(submitted ? settingsErrors(values) : {}),
    ...serverErrors,
  };
  const slugError = errorText(errors.slug);
  const daysError = errorText(errors.days);
  const capacityError = errorText(errors.capacity);
  const priceError = errorText(errors.price);
  const compareAtError = errorText(errors.compareAt);
  const installmentsError = errorText(errors.installments);

  function change(next: Partial<Settings>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
    for (const field of SERVER_FIELDS) {
      if (field in next) setServerErrors((current) => withoutField(current, field));
    }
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
    setNotice(undefined);
    setSaved(false);
    if (Object.keys(settingsErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveCourseSettingsAction(courseId, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      const next = {
        ...values,
        slug: values.slug.trim(),
        days: values.access === 'days' ? values.days.trim() : '',
        capacity: values.capacity.trim(),
        price: values.price.trim(),
        compareAt: values.compareAt.trim(),
        installments: values.installments.trim(),
      };
      setBaseline(next);
      setValues(next);
      setSaved(true);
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

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex max-w-3xl flex-col gap-6"
    >
      {notice ? <Alert tone="error">{tCourses(`errors.${notice}`)}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>{t('section')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id="slug"
            label={<RequiredLabel>{t('slug')}</RequiredLabel>}
            hint={
              slugError
                ? undefined
                : t('slugHint', { address: courseAddressPreview(platformHost, values.slug) })
            }
            error={slugError}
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
          <fieldset>
            <legend id={`${ids}-visibility`} className="mb-2 text-sm font-medium text-text-primary">
              <RequiredLabel>{t('visibility')}</RequiredLabel>
            </legend>
            <RadioCards
              aria-labelledby={`${ids}-visibility`}
              value={values.visibility}
              onValueChange={(visibility) => {
                const chosen = COURSE_VISIBILITIES.find((item) => item === visibility);
                if (chosen) change({ visibility: chosen });
              }}
              options={COURSE_VISIBILITIES.map((visibility) => ({
                value: visibility,
                title: t(`visibilities.${visibility}.title`),
                description: t(`visibilities.${visibility}.description`),
              }))}
              className="sm:grid-cols-3"
            />
          </fieldset>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('price.section')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <FormField
              id="price"
              label={t('price.amount')}
              hint={priceError ? undefined : t('price.amountHint')}
              error={priceError}
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="decimal"
                  autoComplete="off"
                  value={values.price}
                  onChange={(event) => change({ price: event.target.value })}
                />
              )}
            </FormField>
            <FormField
              id="price-currency"
              label={<RequiredLabel>{t('price.currency')}</RequiredLabel>}
            >
              {(field) => (
                <Select
                  {...field}
                  value={values.currency}
                  onChange={(event) => {
                    const chosen = COURSE_CURRENCIES.find((code) => code === event.target.value);
                    if (chosen) change({ currency: chosen });
                  }}
                >
                  {COURSE_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id="price-compare-at"
              label={t('price.compareAt')}
              hint={compareAtError ? undefined : t('price.compareAtHint')}
              error={compareAtError}
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="decimal"
                  autoComplete="off"
                  value={values.compareAt}
                  onChange={(event) => change({ compareAt: event.target.value })}
                />
              )}
            </FormField>
            <FormField
              id="price-installments"
              label={t('price.installments')}
              hint={installmentsError ? undefined : t('price.installmentsHint')}
              error={installmentsError}
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="numeric"
                  autoComplete="off"
                  value={values.installments}
                  onChange={(event) => change({ installments: event.target.value })}
                />
              )}
            </FormField>
          </div>
          <p className="text-sm text-text-secondary">
            {t.rich('price.payments', {
              link: (chunks) => (
                <Link href="/admin/settings/payments" className="underline underline-offset-2">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('access.section')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <fieldset>
            <legend id={`${ids}-access`} className="mb-2 text-sm font-medium text-text-primary">
              <RequiredLabel>{t('access.length')}</RequiredLabel>
            </legend>
            <RadioCards
              aria-labelledby={`${ids}-access`}
              value={values.access}
              onValueChange={(access) => {
                const chosen = COURSE_ACCESSES.find((item) => item === access);
                if (chosen) change({ access: chosen });
              }}
              options={COURSE_ACCESSES.map((access) => ({
                value: access,
                title: t(`access.lengths.${access}.title`),
                description: t(`access.lengths.${access}.description`),
              }))}
              className="sm:grid-cols-2"
            />
          </fieldset>
          {values.access === 'days' ? (
            <FormField
              id="access-days"
              label={<RequiredLabel>{t('access.days')}</RequiredLabel>}
              hint={daysError ? undefined : t('access.daysHint')}
              error={daysError}
            >
              {(field) => (
                <div className="flex items-center gap-2">
                  <Input
                    {...field}
                    required
                    inputMode="numeric"
                    autoComplete="off"
                    value={values.days}
                    onChange={(event) => change({ days: event.target.value })}
                    className="w-32"
                  />
                  <span className="text-sm text-text-secondary">{t('access.daysUnit')}</span>
                </div>
              )}
            </FormField>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id="prerequisite"
              label={t('access.prerequisite')}
              error={errorText(errors.prerequisiteCourseId)}
            >
              {(field) => (
                <Select
                  {...field}
                  value={values.prerequisiteCourseId}
                  onChange={(event) => change({ prerequisiteCourseId: event.target.value })}
                >
                  <option value="">{t('access.noPrerequisite')}</option>
                  {otherCourses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.title}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField
              id="capacity"
              label={t('access.capacity')}
              hint={capacityError ? undefined : t('access.capacityHint')}
              error={capacityError}
            >
              {(field) => (
                <Input
                  {...field}
                  inputMode="numeric"
                  autoComplete="off"
                  value={values.capacity}
                  onChange={(event) => change({ capacity: event.target.value })}
                />
              )}
            </FormField>
          </div>
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('save')}
        extra={
          <>
            <span role="status" className="text-sm text-success-foreground">
              {saved ? t('saved') : null}
            </span>
            <Button variant="ghost" onClick={cancel}>
              {tCourses('cancel')}
            </Button>
          </>
        }
      />
    </form>
  );
}
