'use client';

import { useSnackbar } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import type { ListFailure } from '../../../../../../lib/product-list-actions';

/** The text of a refused list action. */
export function useFailureText(): (failure: ListFailure) => string {
  const t = useTranslations('web.products.list.notices');
  return useCallback(
    (failure: ListFailure) =>
      failure.kind === 'limit'
        ? t('limit', { used: failure.used, limit: failure.limit })
        : t(failure.notice),
    [t],
  );
}

/**
 * What the list says after a row or bulk action: success in the snackbar, a refusal in an alert above the list (it
 * stays until the next action, so it can be read).
 */
export function useListFeedback() {
  const snackbar = useSnackbar();
  const failureText = useFailureText();
  const [problem, setProblem] = useState<string | null>(null);
  return {
    problem,
    succeed: useCallback(
      (message: string) => {
        setProblem(null);
        snackbar.show(message);
      },
      [snackbar],
    ),
    fail: useCallback((failure: ListFailure) => setProblem(failureText(failure)), [failureText]),
    report: setProblem,
    dismiss: useCallback(() => setProblem(null), []),
  };
}

export type ListFeedback = ReturnType<typeof useListFeedback>;
