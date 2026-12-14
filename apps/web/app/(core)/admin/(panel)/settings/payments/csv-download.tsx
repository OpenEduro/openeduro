'use client';

import { Alert, Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import {
  csvDownloadName,
  csvFailure,
  csvFilename,
  quarterParam,
  salesRecordHref,
  type CsvFailure,
  type CsvNotice,
  type Quarter,
} from '../../../../../../lib/invoicing-forms';

export type CsvDownload = { ok: true } | { ok: false; failure: CsvFailure };

/**
 * A CSV of the settings' routes (PLAN 3 invoicing, ADR 0033), fetched and saved without leaving the page (like the
 * data export's button), so a refusal shows in the form instead of an empty error page. One download at a time;
 * `started` fills the status region once the browser saves the file.
 */
export function useCsvDownload(): {
  download: (href: string, fallbackName: string) => Promise<CsvDownload | null>;
  pending: boolean;
  started: boolean;
  reset: () => void;
} {
  const [pending, setPending] = useState(false);
  const [started, setStarted] = useState(false);
  const pendingRef = useRef(false);

  async function download(href: string, fallbackName: string): Promise<CsvDownload | null> {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setPending(true);
    setStarted(false);
    try {
      const response = await fetch(href, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        return { ok: false, failure: csvFailure(response.status, body) };
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = csvDownloadName(response.headers.get('Content-Disposition'), fallbackName);
      document.body.append(link);
      link.click();
      link.remove();
      // Released after the browser has started the download.
      setTimeout(() => URL.revokeObjectURL(url));
      setStarted(true);
      return { ok: true };
    } catch {
      return { ok: false, failure: { kind: 'notice', notice: 'unexpected' } };
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return { download, pending, started, reset: () => setStarted(false) };
}

/**
 * "Pobierz CSV" of "Ewidencja sprzedaży" (an unregistered seller's sales record): the shown quarter's CSV, saved
 * without leaving the page; a refusal shows next to the button.
 */
export function SalesRecordDownload({ quarter }: { quarter: Quarter }) {
  const t = useTranslations('web.settings.invoicing');
  const { download, pending, started } = useCsvDownload();
  const [notice, setNotice] = useState<CsvNotice>();

  async function save() {
    setNotice(undefined);
    const result = await download(
      salesRecordHref(quarter),
      csvFilename('sales-record', quarterParam(quarter)),
    );
    // The sales record has no fields: every refusal shows next to the button.
    if (result && !result.ok) {
      setNotice(result.failure.kind === 'notice' ? result.failure.notice : 'unexpected');
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p role="status" className="text-sm font-medium text-success-foreground">
          {started ? t('download.started') : null}
        </p>
        <Button variant="outline" aria-disabled={pending || undefined} onClick={() => void save()}>
          {t('record.download')}
        </Button>
      </div>
      {notice ? <Alert tone="error">{t(`download.${notice}`)}</Alert> : null}
    </div>
  );
}
