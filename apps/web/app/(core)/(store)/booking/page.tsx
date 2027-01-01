import type { Metadata } from 'next';
import { BookingPage, bookingMetadata } from './booking-page';

export const generateMetadata = (): Promise<Metadata> => bookingMetadata();

/** `/booking`: every meeting type the platform offers; a 404 while it offers none. */
export default function BookingIndexPage() {
  return <BookingPage />;
}
