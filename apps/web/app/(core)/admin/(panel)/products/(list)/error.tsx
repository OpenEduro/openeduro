'use client';

import { Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

/** The panel "Produkty", state "error" (mockup ProductList): the list could not be read; "Spróbuj ponownie" reads it again. */
export default function ProductsError({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations('web.products.list');
  const heading = useRef<HTMLHeadingElement>(null);
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest: unknown }).digest)
      : '';
  // Only the kind is logged; the server has the details under the digest.
  useEffect(() => {
    console.error('The product list failed:', error instanceof Error ? error.name : 'unknown');
  }, [error]);
  return (
    <div className="flex flex-col gap-6">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t('title')}
      </h1>
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger-background p-4 text-sm text-danger-foreground"
      >
        <p>
          <strong>{t('error')}</strong> {t('errorDescription')}{' '}
          {digest ? t('errorCode', { code: digest }) : null}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            // The button goes with the error; keep the focus on the page.
            heading.current?.focus();
            retry();
          }}
        >
          {t('retry')}
        </Button>
      </div>
    </div>
  );
}
