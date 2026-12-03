'use client';

import { Alert, Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { exportData } from './actions';

/** Asks the server for the export and saves it as a file in the browser. */
export function ExportButton() {
  const t = useTranslations('web.privacy');
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  async function download() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailed(false);
    const result = await exportData().catch(() => null);
    if (result?.ok) {
      const url = URL.createObjectURL(new Blob([result.json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      document.body.append(link);
      link.click();
      link.remove();
      // Released after the browser has started the download.
      setTimeout(() => URL.revokeObjectURL(url));
    } else {
      setFailed(true);
    }
    pendingRef.current = false;
    setPending(false);
  }

  return (
    <>
      {failed ? <Alert tone="error">{t('errors.unexpected')}</Alert> : null}
      <Button variant="outline" onClick={download} aria-disabled={pending || undefined}>
        {t('export.download')}
      </Button>
    </>
  );
}
