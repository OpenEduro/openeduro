'use client';

import { Button } from '@openeduro/ui';
import { Download, Link2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** "Pobierz PDF", "Dodaj do LinkedIn" and "Kopiuj link weryfikacji" (mockup StudentCertificate). */
export function CertificateActions({
  pdfHref,
  linkedInHref,
  verifyUrl,
}: {
  pdfHref: string;
  linkedInHref: string;
  verifyUrl: string;
}) {
  const t = useTranslations('web.learn.certificates');
  const [copied, setCopied] = useState<boolean | null>(null);

  async function copy() {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(verifyUrl);
      setCopied(true);
    } catch {
      // No clipboard, e.g. without HTTPS: the address is shown to copy by hand.
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <a href={pdfHref} download>
            <Download aria-hidden="true" />
            {t('pdf')}
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={linkedInHref} target="_blank" rel="noopener noreferrer">
            {t('linkedIn')}
            <span className="sr-only">{t('newTab')}</span>
          </a>
        </Button>
        <Button variant="outline" onClick={() => void copy()}>
          <Link2 aria-hidden="true" />
          {t('copy')}
        </Button>
      </div>
      <p role="status" className="text-sm wrap-anywhere text-text-secondary">
        {copied === null ? '' : copied ? t('copied') : t('copyByHand', { url: verifyUrl })}
      </p>
    </div>
  );
}
