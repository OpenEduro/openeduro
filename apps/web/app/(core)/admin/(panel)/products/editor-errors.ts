import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import type { ProductFieldError } from '../../../../../lib/product-forms';

/** The text of a field error of the product screens (`web.products.editor.errors`). */
export function useProductErrorText(): (
  error: ProductFieldError | undefined,
) => string | undefined {
  const t = useTranslations('web.products.editor.errors');
  return useCallback(
    (error: ProductFieldError | undefined) => (error ? t(error.key, error.values) : undefined),
    [t],
  );
}

/** The errors without one field's: removed, not set to undefined, so a spread cannot hide a newer error. */
export function withoutField<E extends object>(errors: E, field: string): E {
  return Object.fromEntries(Object.entries(errors).filter(([name]) => name !== field)) as E;
}
