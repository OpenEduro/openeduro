'use client';

import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Progress } from '@openeduro/ui';
import type { ImportStatus } from '@openeduro/students';
import type { Refusal } from '@openeduro/students/rules';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PEOPLE_PATH, type PersonNotice } from '../../../../../../lib/people';
import { closeImportAction } from '../actions';

/** How often the page asks how far a running import got. */
const REFRESH_MS = 2_000;
/** Refused rows listed on the page; the CSV holds them all. */
const REFUSALS_SHOWN = 50;

/** An import's progress while the worker does it, then its report until the creator closes it. */
export function ImportReport({
  status,
  refusals,
}: {
  status: ImportStatus;
  refusals: readonly { line: number; email: string; reason: Refusal }[];
}) {
  const t = useTranslations('web.people');
  const router = useRouter();
  const [notice, setNotice] = useState<PersonNotice>();
  const [closing, setClosing] = useState(false);
  const running = status.state === 'running';
  const done = status.added + status.updated + status.refused;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  async function close() {
    if (closing) return;
    setClosing(true);
    setNotice(undefined);
    const result = await closeImportAction().catch(() => null);
    setClosing(false);
    if (result?.ok) {
      router.refresh();
      return;
    }
    const failure = result?.failure;
    setNotice(failure && 'notice' in failure ? failure.notice : 'unexpected');
  }

  const heading = running ? 'running' : status.state === 'stalled' ? 'stalled' : 'done';
  return (
    <Card aria-labelledby="import-state">
      <CardHeader>
        <CardTitle id="import-state">
          <span role="status">{t(`importer.${heading}`)}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {notice ? <Alert tone="error">{t(`errors.${notice}`)}</Alert> : null}
        {status.target ? <p>{t('importer.target', { title: status.target.title })}</p> : null}
        {status.state === 'done' ? null : (
          <>
            <Progress
              aria-label={t(`importer.${heading}`)}
              value={done}
              max={Math.max(status.total, 1)}
            />
            <p className="tabular-nums">{t('importer.progress', { done, total: status.total })}</p>
            <p className="text-text-secondary">
              {t(running ? 'importer.runningHint' : 'importer.stalledHint')}
            </p>
          </>
        )}
        <ul className="flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
          <li>{t('importer.added', { count: status.added })}</li>
          <li>{t('importer.updated', { count: status.updated })}</li>
          <li>{t('importer.refused', { count: status.refused })}</li>
        </ul>
        {status.welcome ? <p className="text-text-secondary">{t('importer.emails')}</p> : null}
        {refusals.length > 0 ? (
          <section aria-labelledby="import-refused" className="flex flex-col gap-2">
            <h3 id="import-refused" className="font-semibold">
              {t('importer.refusedTitle')}
            </h3>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {refusals.slice(0, REFUSALS_SHOWN).map((row) => (
                <li key={row.line} className="flex flex-wrap justify-between gap-x-4 px-3 py-2">
                  <span className="min-w-0 break-all">
                    {t('importer.line', { line: row.line, email: row.email })}
                  </span>
                  <span className="text-danger-foreground">
                    {t(`importer.refusals.${row.reason}`)}
                  </span>
                </li>
              ))}
              {refusals.length > REFUSALS_SHOWN ? (
                <li className="px-3 py-2 text-text-secondary">
                  {t('importer.more', { count: refusals.length - REFUSALS_SHOWN })}
                </li>
              ) : null}
            </ul>
          </section>
        ) : null}
        {running ? null : (
          <div className="flex flex-wrap gap-2">
            {refusals.length > 0 ? (
              <Button asChild variant="outline">
                <a href={`${PEOPLE_PATH}/import/refused`} download>
                  <Download aria-hidden="true" />
                  {t('importer.download')}
                </a>
              </Button>
            ) : null}
            <Button onClick={() => void close()} disabled={closing}>
              {t('importer.close')}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
