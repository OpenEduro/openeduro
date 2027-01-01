import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { firstParam, type SearchParams } from '../../../(auth)/auth-page';
import { ConfirmBooking } from './confirm-booking';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.booking.confirm');
  return { title: t('title'), robots: { index: false, follow: false } };
}

/** Where the email about a free meeting leads (ADR 0058, D3): its client confirms with a button. */
export default async function ConfirmBookingPage({ searchParams }: { searchParams: SearchParams }) {
  return <ConfirmBooking token={firstParam((await searchParams).token) ?? ''} />;
}
