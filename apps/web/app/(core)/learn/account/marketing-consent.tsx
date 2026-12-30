'use client';

import { Alert, Card, CardContent, CardHeader, CardTitle, Checkbox } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { setMarketingAction } from './actions';

/** "Nowości i oferty" (ADR 0042): given and withdrawn with one tick, saved at once. */
export function MarketingConsent({ given, platform }: { given: boolean; platform: string }) {
  const t = useTranslations('web.learn.settings.marketing');
  const tLegal = useTranslations('web.legal');
  const id = useId();
  const [checked, setChecked] = useState(given);
  const [result, setResult] = useState<'saved' | 'withdrawn' | 'failed' | null>(null);
  const pending = useRef(false);

  async function change(next: boolean) {
    if (pending.current) return;
    pending.current = true;
    setChecked(next);
    setResult(null);
    const ok = await setMarketingAction(next).catch(() => false);
    pending.current = false;
    if (!ok) setChecked(!next);
    setResult(ok ? (next ? 'saved' : 'withdrawn') : 'failed');
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {result === 'failed' ? <Alert tone="error">{t('failed')}</Alert> : null}
        <div className="flex items-start gap-2">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={checked}
            onCheckedChange={(state) => void change(state === true)}
          />
          <label htmlFor={id} className="text-sm">
            {tLegal('marketing', { platform })}
          </label>
        </div>
        <p role="status" className="text-sm font-medium text-success-foreground empty:hidden">
          {result === 'saved' || result === 'withdrawn' ? t(result) : null}
        </p>
      </CardContent>
    </Card>
  );
}
