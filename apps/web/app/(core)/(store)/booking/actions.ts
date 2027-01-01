'use server';

import { studentBrand } from '@openeduro/app';
import { book, getBooking, isTimeZone } from '@openeduro/booking';
import { holdConsents, legalKey, recordConsents } from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { FALLBACK_BRAND_COLOR, bookingConfirmEmail } from '@openeduro/email';
import { paymentSettings } from '@openeduro/payments';
import { getLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import { getAuth } from '../../../../lib/auth';
import { bookErrors, type BookResult } from '../../../../lib/book-forms';
import { PUBLIC_BOOKING_PATH, bookingNotice } from '../../../../lib/booking-forms';
import { getBus } from '../../../../lib/bus';
import { readCalendar } from '../../../../lib/calendars';
import { clientOf, takeClaim } from '../../../../lib/claim-limit';
import { getOrm } from '../../../../lib/db';
import { freeClaimConsents, legalLinks } from '../../../../lib/legal';
import { getMailer } from '../../../../lib/mailer';
import type { StudentPlatform } from '../../../../lib/student-platform';
import { bookableTypes, bookingVisit, startsOf } from './load';

// Server actions of the public booking page (mockup BookingPage, ADR 0058). Anyone may call them: they check the shape
// of what came, limit each client, and leave every rule to the booking module.

/** Bookings tried from one client per window, whatever became of them. */
const BOOKINGS_PER_WINDOW = 20;
/** Confirmations sent to one address per window. */
const EMAILS_PER_WINDOW = 5;

const VALUES = z.object({
  typeId: z.uuid(),
  start: z.union([z.literal(''), z.iso.datetime()]),
  name: z.string().max(400),
  email: z.string().max(400),
  answer: z.string().max(2000),
  rules: z.boolean(),
  terms: z.boolean(),
  marketing: z.boolean(),
  timeZone: z.string().max(64).refine(isTimeZone),
  legalKey: z.string().max(2000),
  /** What the page said the meeting costs, so nobody books at a price they did not see. */
  price: z.string().max(40).nullable(),
});

/** The free times of another type; null when it is no longer offered. */
export async function bookingTimesAction(typeId: unknown): Promise<string[] | null> {
  const id = z.uuid().safeParse(typeId);
  if (!id.success) return null;
  const { area, types } = await bookingVisit();
  const type = types.find((each) => each.id === id.data);
  if (!type) return null;
  const tenantId = area.platform.id;
  await readCalendar(tenantId);
  return withTenant(await getOrm(), tenantId, (em) =>
    startsOf({ em, tenantId }, type, area.timeZone),
  );
}

/**
 * "Przejdź do płatności" or "Zarezerwuj" (D2–D4). Somebody signed in books for their own account: from a package when
 * they have one for the type, or at once when it is free. Anybody else holds the time until they pay or click the
 * link in the email, and nothing tells whether the email has an account.
 */
export async function bookAction(input: unknown): Promise<BookResult> {
  const parsed = VALUES.safeParse(input);
  if (!parsed.success) return { ok: false, notice: 'unexpected' };
  const values = parsed.data;
  const { area, user } = await bookingVisit();
  if (area.closed) return { ok: false, notice: 'notFound' };
  const tenantId = area.platform.id;
  const orm = await getOrm();
  const client = clientOf((await headers()).get('x-forwarded-for'));
  if (!takeClaim(`booking:${client}`, Date.now(), BOOKINGS_PER_WINDOW)) {
    return { ok: false, notice: 'tooManyTries' };
  }
  try {
    const { type, ready } = await withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      const types = await bookableTypes(context, user?.id ?? null);
      return {
        type: types.find(({ id }) => id === values.typeId),
        ready: (await paymentSettings(context)).state === 'connected',
      };
    });
    if (!type) return { ok: false, notice: 'notFound' };
    const fromPackage = type.left > 0;
    const paid = !fromPackage && type.price.amount > 0;
    if (values.price !== `${type.price.amount}:${type.price.currency}`) {
      return { ok: false, notice: 'conflict' };
    }
    if (paid && !ready) return { ok: false, notice: 'notReady' };
    const documents = await legalLinks(area);
    // A paid meeting's documents are accepted with its order; a package's were with its own.
    const asks = !paid && !fromPackage;
    if (asks && values.legalKey !== legalKey(documents)) {
      return { ok: false, notice: 'legalChanged' };
    }
    const email = user?.email ?? values.email.trim().toLowerCase();
    const fields = bookErrors({ ...values, email }, { legal: asks && documents.length > 0 });
    if (Object.keys(fields).length > 0) return { ok: false, fields };

    const by = fromPackage ? 'package' : paid ? 'payment' : user ? 'now' : 'email';
    // Emails to an address nobody proved is theirs: few, whoever asks for them.
    if (by === 'email' && !takeClaim(`booking-email:${email}`, Date.now(), EMAILS_PER_WINDOW)) {
      return { ok: false, notice: 'tooManyTries' };
    }
    const bus = await getBus();
    const locale = await getLocale();
    const given = {
      locale,
      source: 'free-claim' as const,
      consents: asks ? await freeClaimConsents(values, documents, area.platform.name) : [],
    };
    await readCalendar(tenantId, { fresh: true });
    const { bookingId, token } = await withTenant(orm, tenantId, async (em) => {
      const context = { em, tenantId };
      const booked = await book(context, bus, {
        typeId: type.id,
        startsAt: new Date(values.start),
        by,
        client: { userId: user?.id ?? null, name: values.name, email, timeZone: values.timeZone },
        answer: values.answer,
        timeZone: area.timeZone,
      });
      if (by === 'now' && user && given.consents.length > 0) {
        await recordConsents(context, bus, { ...given, userId: user.id });
      }
      // Nobody proved this email is theirs yet: the consents count once the link is confirmed (ADR 0042, D7).
      if (by === 'email' && booked.token)
        await holdConsents(context, { ...given, token: booked.token });
      return booked;
    });
    if (by === 'payment') {
      return { ok: true, status: 'pay', path: `${PUBLIC_BOOKING_PATH}/pay/${token}` };
    }
    if (!token) return { ok: true, status: 'booked' };
    await sendConfirmation(area, { bookingId, token, locale });
    return { ok: true, status: 'email' };
  } catch (error) {
    const notice = bookingNotice(error);
    if (notice === 'unexpected') {
      // The kind only: the request held the client's details (invariant 11).
      console.error('Booking a meeting failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, notice };
  }
}

/** The link that makes a free meeting certain, in the platform's brand. */
async function sendConfirmation(
  area: StudentPlatform,
  { bookingId, token, locale }: { bookingId: string; token: string; locale: string },
): Promise<void> {
  const tenantId = area.platform.id;
  const { booking, brand } = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    return { booking: await getBooking(context, bookingId), brand: await studentBrand(context) };
  });
  if (!booking) return;
  const origin = getAuth().studentAreaOrigin(area.platform);
  await getMailer().send(
    bookingConfirmEmail({
      locale: locale === 'en' ? 'en' : 'pl',
      to: booking.client.email,
      brand: { platform: area.platform.name, ...brand, color: brand.color ?? FALLBACK_BRAND_COLOR },
      meeting: {
        title: booking.typeName,
        minutes: booking.minutes,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        timeZone: booking.client.timeZone,
        place: booking.place,
        placeDetails: booking.placeDetails,
      },
      url: `${origin}${PUBLIC_BOOKING_PATH}/confirm?token=${encodeURIComponent(token)}`,
    }),
  );
}
