import type { CertificateDetail } from '@openeduro/certificates';
import { Link } from '@openeduro/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import { dayDate, ownCertificatePath } from '../../../lib/certificate-forms';

/** "Twoje certyfikaty" on the student's home (ADR 0057, D9): the ones no course on this page leads to. */
export async function MyCertificates({
  certificates,
}: {
  certificates: readonly CertificateDetail[];
}) {
  if (certificates.length === 0) return null;
  const t = await getTranslations('web.learn.certificates');
  const format = await getFormatter();
  return (
    <section aria-labelledby="my-certificates" className="flex flex-col gap-4">
      <h2 id="my-certificates" className="text-lg font-medium">
        {t('title')}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
        {certificates.map(({ id, courseTitle, number, issuedOn, revokedAt }) => (
          <li
            key={id}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4"
          >
            <Link
              href={ownCertificatePath(id)}
              className="rounded-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {courseTitle}
            </Link>
            <span className="text-sm text-text-secondary">
              {t(revokedAt ? 'lineRevoked' : 'line', {
                number,
                date: format.dateTime(dayDate(issuedOn), { dateStyle: 'medium', timeZone: 'UTC' }),
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
