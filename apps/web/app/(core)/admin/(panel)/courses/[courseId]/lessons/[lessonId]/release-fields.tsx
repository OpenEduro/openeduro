'use client';

import { LESSON_RELEASES } from '@openeduro/courses/rules';
import { FormField, Input, Select } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { FieldErrors, LessonValues } from '../../../../../../../../lib/course-forms';
import { RequiredLabel } from '../../../../../../(auth)/form-kit';
import { useCourseErrorText } from '../../../form-errors';

type Release = Pick<LessonValues, 'release' | 'days' | 'date'>;

/** "Kiedy dostępna" of a lesson or a quiz. */
export function ReleaseSelect({
  value,
  onChange,
}: {
  value: Release['release'];
  onChange: (next: Partial<Release>) => void;
}) {
  const t = useTranslations('web.courses.lesson');
  return (
    <FormField id={`${useId()}-release`} label={<RequiredLabel>{t('release')}</RequiredLabel>}>
      {(field) => (
        <Select
          {...field}
          value={value}
          onChange={(event) => {
            const release = LESSON_RELEASES.find((item) => item === event.target.value);
            if (release) onChange({ release });
          }}
        >
          {LESSON_RELEASES.map((release) => (
            <option key={release} value={release}>
              {t(`releases.${release}`)}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}

/** The days or the date the chosen release needs; nothing for one at once. */
export function ReleaseDetail({
  values,
  errors,
  onChange,
}: {
  values: Release;
  errors: FieldErrors;
  onChange: (next: Partial<Release>) => void;
}) {
  const t = useTranslations('web.courses.lesson');
  const errorText = useCourseErrorText();
  const ids = useId();
  const daysError = errorText(errors.days);
  if (values.release === 'days') {
    return (
      <FormField
        id={`${ids}-days`}
        label={<RequiredLabel>{t('days')}</RequiredLabel>}
        hint={daysError ? undefined : t('daysHint')}
        error={daysError}
      >
        {(field) => (
          <span className="flex items-center gap-2">
            <Input
              {...field}
              required
              inputMode="numeric"
              className="w-24"
              value={values.days}
              onChange={(event) => onChange({ days: event.target.value })}
            />
            <span aria-hidden="true" className="text-sm text-text-secondary">
              {t('daysUnit')}
            </span>
          </span>
        )}
      </FormField>
    );
  }
  if (values.release !== 'date') return null;
  return (
    <FormField
      id={`${ids}-date`}
      label={<RequiredLabel>{t('date')}</RequiredLabel>}
      error={errorText(errors.date)}
    >
      {(field) => (
        <Input
          {...field}
          required
          type="date"
          className="sm:max-w-xs"
          value={values.date}
          onChange={(event) => onChange({ date: event.target.value })}
        />
      )}
    </FormField>
  );
}
