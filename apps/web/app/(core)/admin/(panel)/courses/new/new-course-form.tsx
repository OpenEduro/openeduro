'use client';

import { COURSE_LANGUAGES, COURSE_STARTS, COURSE_TITLE_MAX_LENGTH } from '@openeduro/courses/rules';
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
  useSnackbar,
} from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  courseAddressPreview,
  newCourseErrors,
  newCourseTitle,
  type CourseNotice,
  type FieldErrors,
  type NewCourseValues,
} from '../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../(auth)/form-kit';
import { createCourseAction } from '../actions';
import { useCourseErrorText, withoutField } from '../form-errors';

const INITIAL: NewCourseValues = {
  title: '',
  slug: '',
  language: 'pl',
  start: 'empty',
  sourceId: '',
};

/** The form of mockup `NewCourse`; on success the new course opens on its program. */
export function NewCourseForm({
  sources,
  platformHost,
}: {
  sources: readonly { id: string; title: string }[];
  platformHost: string;
}) {
  const t = useTranslations('web.courses.new');
  const tCourses = useTranslations('web.courses');
  const errorText = useCourseErrorText();
  const router = useRouter();
  const snackbar = useSnackbar();
  const ids = useId();
  const [values, setValues] = useState(INITIAL);
  const [submitted, setSubmitted] = useState(false);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [notice, setNotice] = useState<CourseNotice>();
  const [limit, setLimit] = useState<{ used: number; limit: number }>();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();

  const errors: FieldErrors = { ...(submitted ? newCourseErrors(values) : {}), ...serverErrors };
  const titleError = errorText(errors.title);
  const slugError = errorText(errors.slug);
  const sourceError = errorText(errors.sourceId);

  function change(field: keyof NewCourseValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setServerErrors((current) => withoutField(current, field));
  }

  /** A new name; the address that follows it changes too, and loses an error about the old address. */
  function changeTitle(title: string) {
    const next = newCourseTitle(values, title);
    setValues(next);
    setServerErrors((current) => {
      const rest: FieldErrors = withoutField(current, 'title');
      return next.slug === values.slug ? rest : withoutField(rest, 'slug');
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setNotice(undefined);
    if (Object.keys(newCourseErrors(values)).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await createCourseAction(values).catch(() => null);
    if (result?.ok) {
      // Stays pending: the program opens next.
      snackbar.show(t('created'));
      router.push(`/admin/courses/${result.value}`);
      return;
    }
    pendingRef.current = false;
    setPending(false);
    const failure = result?.failure ?? { kind: 'notice', notice: 'unexpected' };
    if (failure.kind !== 'fields' && failure.kind !== 'limit') {
      setNotice(failure.kind === 'notice' ? failure.notice : 'unexpected');
      return;
    }
    if (failure.kind === 'limit') {
      setLimit({ used: failure.used, limit: failure.limit });
      setServerErrors({ title: { key: 'limitReached' } });
    } else {
      setServerErrors(failure.fields);
    }
    focusFirstInvalid();
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-busy={pending || undefined}
      className="flex flex-col gap-6"
    >
      {limit ? (
        <Alert tone="error">
          <strong>{t('limit', limit)}</strong> {t('limitDescription')}
        </Alert>
      ) : null}
      {notice ? <Alert tone="error">{tCourses(`errors.${notice}`)}</Alert> : null}
      <Card>
        <CardHeader>
          <CardTitle>{t('basics')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FormField
            id="title"
            label={<RequiredLabel>{t('name')}</RequiredLabel>}
            aside={tCourses('counter', {
              count: values.title.length,
              max: COURSE_TITLE_MAX_LENGTH,
            })}
            error={titleError}
          >
            {(field) => (
              <Input
                {...field}
                required
                placeholder={t('namePlaceholder')}
                value={values.title}
                onChange={(event) => changeTitle(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="slug"
            label={<RequiredLabel>{t('slug')}</RequiredLabel>}
            hint={slugError ? undefined : courseAddressPreview(platformHost, values.slug)}
            error={slugError}
          >
            {(field) => (
              <Input
                {...field}
                required
                autoComplete="off"
                spellCheck={false}
                value={values.slug}
                onChange={(event) => change('slug', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id="language"
            label={<RequiredLabel>{t('language')}</RequiredLabel>}
            hint={t('languageHint')}
          >
            {(field) => (
              <Select
                {...field}
                value={values.language}
                onChange={(event) => change('language', event.target.value)}
                className="sm:max-w-xs"
              >
                {COURSE_LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {t(`languages.${language}`)}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('startSection')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <fieldset>
            <legend id={`${ids}-start`} className="mb-2 text-sm font-medium text-text-primary">
              <RequiredLabel>{t('start')}</RequiredLabel>
            </legend>
            <RadioCards
              aria-labelledby={`${ids}-start`}
              value={values.start}
              onValueChange={(start) => change('start', start)}
              options={COURSE_STARTS.map((start) => ({
                value: start,
                title: t(`starts.${start}.title`),
                description: t(`starts.${start}.description`),
                // Nothing to copy on a platform without courses.
                disabled: start === 'copy' && sources.length === 0,
              }))}
              className="sm:grid-cols-2 xl:grid-cols-4"
            />
          </fieldset>
          {values.start === 'copy' ? (
            <FormField
              id="sourceId"
              label={<RequiredLabel>{t('source')}</RequiredLabel>}
              hint={sourceError ? undefined : t('sourceHint')}
              error={sourceError}
            >
              {(field) => (
                <Select
                  {...field}
                  value={values.sourceId}
                  onChange={(event) => change('sourceId', event.target.value)}
                >
                  <option value="">{t('sourcePlaceholder')}</option>
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.title}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          ) : null}
        </CardContent>
      </Card>
      <SaveBar
        saveLabel={t('submit')}
        extra={
          <Button asChild variant="ghost">
            <Link href="/admin/courses">{tCourses('cancel')}</Link>
          </Button>
        }
      />
    </form>
  );
}
