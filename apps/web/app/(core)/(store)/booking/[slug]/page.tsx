import type { Metadata } from 'next';
import { BookingPage, bookingMetadata } from '../booking-page';

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return bookingMetadata((await params).slug);
}

/** `/booking/<address>`: the same page with one meeting type chosen, for links and buttons. */
export default async function BookingTypePage({ params }: { params: Params }) {
  return <BookingPage slug={(await params).slug} />;
}
