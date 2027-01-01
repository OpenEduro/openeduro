import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { studentPlatform } from '../../../../lib/student-platform';
import { VerifyForm } from './verify-form';
import { VerifyHeading } from './verify-heading';

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: (await getTranslations('web.verify'))('title'),
    robots: { index: false, follow: false },
  };
}

/** Mockup `CertificateVerify` (ADR 0057): anyone checks a certificate of the platform by its number. */
export default async function VerifyPage() {
  const area = await studentPlatform();
  if (area.closed) return null;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <VerifyHeading platform={area.platform.name} />
      <VerifyForm />
    </div>
  );
}
