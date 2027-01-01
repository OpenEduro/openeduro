import { cn } from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import type { Verified } from '../../../../lib/certificate-check';
import { dayDate } from '../../../../lib/certificate-forms';

const TONES = {
  valid: 'bg-success-background text-success-foreground',
  revoked: 'bg-danger-background text-danger-foreground',
  expired: 'bg-warning-background text-warning-foreground',
  unknown: 'bg-surface-muted text-text-primary',
} as const;

/** The answer of mockup `CertificateVerify`; null when there is no such certificate. */
export function Verification({ found }: { found: Verified | null }) {
  const t = useTranslations('web.verify');
  const format = useFormatter();
  const day = (date: string) =>
    format.dateTime(dayDate(date), { dateStyle: 'long', timeZone: 'UTC' });
  const status = found?.status ?? 'unknown';
  return (
    <div className={cn('flex flex-col gap-3 rounded-xl p-6', TONES[status])}>
      <h2 className="text-lg font-semibold">{t(`results.${status}`)}</h2>
      {found ? (
        <>
          {found.revokedOn ? <p>{t('revokedOn', { date: day(found.revokedOn) })}</p> : null}
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
            {(
              [
                ['name', found.name],
                ['course', found.courseTitle],
                ['issuer', found.issuer],
                ['number', found.number],
                ['issued', day(found.issuedOn)],
                [
                  'validity',
                  found.expiresOn ? t('until', { date: day(found.expiresOn) }) : t('always'),
                ],
              ] as const
            ).map(([fact, value]) => (
              <div key={fact} className="contents">
                <dt className="text-sm sm:pt-0.5">{t(`facts.${fact}`)}</dt>
                <dd className="font-medium wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p>{t('unknownHint')}</p>
      )}
    </div>
  );
}
