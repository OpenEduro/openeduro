'use client';

import { COURSE_VISIBILITIES, type CourseVisibility } from '@openeduro/courses/rules';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  FormField,
  Input,
  RadioCards,
  SaveBar,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  courseAddressPreview,
  courseSettingsErrors,
  type CourseNotice,
  type FieldErrors,
} from '../../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../../(auth)/form-kit';
import { saveCourseSettingsAction } from '../../actions';
import { useCourseErrorText, withoutField } from '../../form-errors';

interface Settings {
  slug: string;
  visibility: CourseVisibility;
}

/** The form of mockup `CourseSettings` in PLAN 2.1: the address and the visibility, saved from the sticky bar. */
export function CourseSettingsForm({
  courseId,
  initial,
  platformHost,
}: {
  courseId: string;
  initial: Settings;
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
    ...(submitted ? courseSettingsErrors(values) : {}),
    ...serverErrors,
  };
  const slugError = errorText(errors.slug);

  function change(next: Partial<Settings>) {
    setValues((current) => ({ ...current, ...next }));
    setSaved(false);
    if ('slug' in next) setServerErrors((current) => withoutField(current, 'slug'));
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
    if (Object.keys(courseSettingsErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await saveCourseSettingsAction(courseId, values).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) {
      const next = { ...values, slug: values.slug.trim() };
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
