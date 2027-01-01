import { Link } from '@openeduro/ui';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { checkCertificate } from '../../../../../lib/certificate-check';
import { VERIFY_PATH } from '../../../../../lib/certificate-forms';
import { studentPlatform } from '../../../../../lib/student-platform';
import { Verification } from '../verification';
import { VerifyHeading } from '../verify-heading';

/** The title names nobody: a certificate is a person's. */
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations('web.verify'))('title'),
    robots: { index: false, follow: false },
  };
}

/** Where a certificate's link and QR code lead (ADR 0057, D7): whoever has the link sees the whole name. */
export default async function VerifyCodePage({ params }: { params: Promise<{ code: string }> }) {
  const area = await studentPlatform();
  if (area.closed) return null;
  const { code } = await params;
  const t = await getTranslations('web.verify');
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <VerifyHeading platform={area.platform.name} />
      <Verification found={await checkCertificate(area, { code })} />
      <Link
        href={VERIFY_PATH}
        className="self-start rounded-sm font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t('another')}
      </Link>
    </div>
  );
}
