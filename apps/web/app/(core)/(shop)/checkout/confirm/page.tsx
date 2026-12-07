import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ConfirmClaim } from './confirm-claim';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.freeClaim.confirm');
  return { title: t('title') };
}

/** Where a free claim's email link leads (D7, ADR 0032): the buyer confirms with a button. */
export default async function ConfirmClaimPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const token = (await searchParams).token;
  return <ConfirmClaim token={(Array.isArray(token) ? token[0] : token) ?? ''} />;
}
