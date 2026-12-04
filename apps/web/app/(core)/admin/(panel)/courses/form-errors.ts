import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { CourseFieldError, FieldErrors } from '../../../../../lib/course-forms';

/** The text of a field error of the course screens (`web.courses.errors`). */
export function useCourseErrorText(): (error: CourseFieldError | undefined) => string | undefined {
  const t = useTranslations('web.courses.errors');
  return useCallback(
    (error: CourseFieldError | undefined) => (error ? t(error.key, error.values) : undefined),
    [t],
  );
}

/** The errors without one field's: removed, not set to undefined, so a spread cannot hide a newer error. */
export function withoutField<F extends string>(errors: FieldErrors<F>, field: F): FieldErrors<F> {
  return Object.fromEntries(
    Object.entries(errors).filter(([name]) => name !== field),
  ) as FieldErrors<F>;
}
