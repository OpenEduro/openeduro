import type { Auth } from '@openeduro/auth';
import {
  BookingError,
  attachOrder,
  bookingAnswerEnds,
  bookingByToken,
  bookingCanceled,
  bookingChanged,
  bookingConfirmed,
  bookingHoldEnds,
  bookingLinked,
  bookingReminderDue,
  bookingSyncDue,
  calendarFile,
  cancelRefunded,
  deleteAnswer,
  deleteMeetingType,
  getBooking,
  getMeetingType,
  givePackage,
  releaseHold,
  serviceOf,
  settlePaidBooking,
  stopPackages,
  syncMeeting,
  type BookingDetail,
  type CalendarDeps,
} from '@openeduro/booking';
import { returnCouponUse } from '@openeduro/coupons';
import {
  bookingCanceledEmail,
  bookingEmail,
  teamBookingEmail,
  type EmailMeeting,
} from '@openeduro/email';
import {
  PaymentError,
  abandonCheckout,
  accessChanged,
  getOrder,
  orderAccess,
  orderCanceled,
  orderPaid,
  orderRefunded,
  refundOrder,
  type PaymentDeps,
  type SaleItem,
} from '@openeduro/payments';
import {
  defineModule,
  on,
  type EventBus,
  type ModuleDefinition,
  type TenantContext,
} from '@openeduro/platform';
import {
  ProductError,
  productAccess,
  productAccessGranted,
  productSale,
  sellsMeetingsOf,
  setProductMeetings,
  type ProductMeetings,
} from '@openeduro/products';
import { startSale, withCoupon, type CartSale, type PayInput, type StartedSale } from './checkout';
import { platformTimeZone } from './invoices';
import { studentBrand } from './student-brand';

// Meetings composed over the modules (ADR 0058): payments pay for them, products sell packages of them, and both sides
// are told by email. The booking module knows none of these.

/** What an order, or an access given by hand or for free, is called as the source of its packages. */
const orderSource = (orderId: string) => `order:${orderId}`;
export const accessSource = (accessId: string) => `access:${accessId}`;

/** The meetings a product gives: its own, or those of the products in a bundle. */
async function meetingsIn(
  context: TenantContext,
  productId: string,
): Promise<(ProductMeetings & { productId: string; title: string })[]> {
  const product = await productSale(context, productId);
  if (!product) return [];
  const { title, meetings, items = [] } = product;
  const given = meetings ? [{ ...meetings, productId, title }] : [];
  for (const item of items) {
    // A bundle never holds another one, so this goes one step down.
    if (item.kind === 'product') given.push(...(await meetingsIn(context, item.refId)));
  }
  return given;
}

/** Gives the packages a product holds. */
async function givePackages(
  context: TenantContext,
  { productId, userId, source }: { productId: string; userId: string; source: string },
): Promise<void> {
  for (const { productId: id, title, typeId, count } of await meetingsIn(context, productId)) {
    await givePackage(context, { userId, source, productId: id, title, typeId, total: count });
  }
}

/** The meeting as its checkout sells it: alone, at once, at the price it was booked at. */
const saleItem = ({ id, typeName, price }: BookingDetail): SaleItem => ({
  kind: 'booking',
  refId: id,
  title: typeName,
  amount: price.amount,
  currency: price.currency,
  installments: null,
});

/** The price of a held meeting with the coupon's discount, for the payment page's summary. */
export const bookingSale = (
  context: TenantContext,
  booking: BookingDetail,
  request: Pick<PayInput, 'couponCode' | 'now'> & { buyer?: PayInput['buyer'] },
): Promise<CartSale> =>
  withCoupon(context, { items: [saleItem(booking)], unavailable: [], offers: [] }, request);

/**
 * Starts paying for a held meeting (D2): an order of its own, in the transaction that ties it to the time. An earlier
 * unpaid order for the same meeting is given up first. Refused with `hold-ended` once the time was given up, and with
 * `conflict` while an earlier payment is on its way.
 */
export async function startBookingCheckout(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  {
    token,
    userId,
    ...input
  }: Omit<PayInput, 'buyer' | 'installments'> & { token: string; userId: string },
): Promise<StartedSale> {
  const booking = await bookingByToken(context, token);
  if (booking?.status !== 'held' || booking.awaits !== 'payment') {
    throw new BookingError('hold-ended');
  }
  const closings: (() => Promise<boolean>)[] = [];
  if (booking.orderId) {
    const given = await abandonCheckout(context, deps, booking.orderId);
    if (!given) throw new BookingError('conflict');
    await returnCouponUse(context, booking.orderId);
    closings.push(given.close);
  }
  const buyer = { userId, email: booking.client.email, name: booking.client.name };
  return startSale(
    context,
    deps,
    events,
    (at) => bookingSale(context, booking, { couponCode: input.couponCode ?? null, buyer, now: at }),
    { ...input, buyer, installments: 1 },
    {
      closings,
      keep: (orderId) =>
        attachOrder(context, events, {
          bookingId: booking.id,
          orderId,
          replaces: booking.orderId,
          ...(input.now ? { now: input.now } : {}),
        }),
    },
  );
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A payment on its way is asked about again this often, and for this long: Stripe ends a checkout after a day. */
const PAYMENT_CHECK_MS = 10 * MINUTE_MS;
const PAYMENT_WAIT_MS = 26 * HOUR_MS;

/**
 * The end of a held time (D2, D3): its unpaid order is given up and Stripe's checkout closed, and the time is free
 * again. A payment already on its way keeps the time until it is known.
 */
async function endHold(
  context: TenantContext,
  deps: PaymentDeps,
  events: EventBus,
  bookingId: string,
  now: Date = new Date(),
): Promise<void> {
  const booking = await getBooking(context, bookingId);
  // Certain by now, given up, or its end was put off (another job comes then).
  if (booking?.status !== 'held' || !booking.heldUntil || booking.heldUntil > now) return;
  const { orderId, heldUntil } = booking;
  if (!orderId) {
    await releaseHold(context, { bookingId, now });
    return;
  }
  const given = await abandonCheckout(context, deps, orderId).catch((error: unknown) => {
    // Stripe does not answer: nobody knows whether somebody is paying, so the time waits like a payment on its way.
    if (error instanceof PaymentError && error.code === 'stripe-unreachable') return null;
    throw error;
  });
  if (!given && now.getTime() - heldUntil.getTime() < PAYMENT_WAIT_MS) {
    const startAfter = new Date(now.getTime() + PAYMENT_CHECK_MS);
    await events.emit(context, bookingHoldEnds, { bookingId }, { startAfter });
    return;
  }
  await releaseHold(context, { bookingId, now });
  if (!given) return;
  await returnCouponUse(context, orderId);
  // Last, as Stripe does not roll back; paid meanwhile, everything here does and the job runs again.
  if (!(await given.close()))
    throw new Error('The meeting was paid for while its time was given up');
}

/** Jobs that need Stripe try for more than a day: the client was told that the money goes back. */
const MONEY_RETRIES = { retryLimit: 11, retryDelaySeconds: 30 };

async function giveBack(context: TenantContext, deps: PaymentDeps, orderId: string): Promise<void> {
  try {
    await refundOrder(context, deps, orderId);
  } catch (error) {
    // Nothing is left to give back: refunded before, or paid with a coupon for nothing.
    if (!(error instanceof PaymentError && error.code === 'not-refundable')) throw error;
  }
}

/** Meetings follow the payments and the accesses that pay for them, and give the money back when they are cancelled. */
export function bookingPaymentModule({
  auth,
  payments,
  events,
}: {
  auth: () => Pick<Auth, 'memberRole'>;
  payments: () => PaymentDeps;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  // Reads the order again each time, so a repeated or late job leaves things as the order is.
  const follow = async ({ orderId }: { orderId: string }, context: TenantContext) => {
    const order = await getOrder(context, orderId);
    const access = await orderAccess(context, orderId);
    if (!order || !access) return;
    const { userId } = order.buyer;
    const isMember = Boolean(await auth().memberRole(context.tenantId, userId));
    const bus = await events();
    const source = orderSource(orderId);
    if (order.items.some(({ kind }) => kind === 'booking')) {
      if (access === 'open') {
        const has = await settlePaidBooking(context, bus, {
          orderId,
          userId: isMember ? userId : null,
        });
        // No meeting is tied to this order any more, e.g. another one pays for it: nothing was sold.
        if (!has) await giveBack(context, payments(), orderId);
      } else if (access === 'closed') await cancelRefunded(context, bus, orderId);
    }
    if (access !== 'open') {
      await stopPackages(context, bus, { source, cancel: access === 'closed' ? 'refund' : null });
      return;
    }
    if (!isMember) return;
    for (const { kind, refId } of order.items) {
      if (kind === 'product') await givePackages(context, { productId: refId, userId, source });
    }
  };
  return defineModule({
    id: 'booking-payment',
    version: '1.0.0',
    dependsOn: ['booking', 'payments', 'products', 'coupons'],
    listens: [
      on(orderPaid, 'job', follow, MONEY_RETRIES),
      on(orderRefunded, 'job', follow),
      on(orderCanceled, 'job', follow),
      on(accessChanged, 'job', follow),
      on(productAccessGranted, 'job', async ({ accessId }, context) => {
        const access = await productAccess(context, accessId);
        // A purchase's packages come from its order; an access that ended since gives nothing.
        if (!access || access.source === 'purchase') return;
        if (access.accessUntil && access.accessUntil <= new Date()) return;
        const { productId, userId, grantedAt } = access;
        const source = `${accessSource(accessId)}:${grantedAt.getTime()}`;
        await givePackages(context, { productId, userId, source });
      }),
      on(
        bookingHoldEnds,
        'job',
        async ({ bookingId }, context) => endHold(context, payments(), await events(), bookingId),
        MONEY_RETRIES,
      ),
      on(
        bookingCanceled,
        'job',
        async ({ bookingId }, context) => {
          const booking = await getBooking(context, bookingId);
          if (!booking?.refundDue || !booking.orderId) return;
          await giveBack(context, payments(), booking.orderId);
        },
        MONEY_RETRIES,
      ),
      on(bookingAnswerEnds, 'job', ({ bookingId }, context) => deleteAnswer(context, bookingId)),
    ],
  });
}

const meetingOf = (booking: BookingDetail, timeZone: string): EmailMeeting => ({
  title: booking.typeName,
  minutes: booking.minutes,
  startsAt: booking.startsAt,
  endsAt: booking.endsAt,
  timeZone,
  place: booking.place,
  placeDetails: booking.placeDetails,
});

/** The meeting for a calendar; `title` names it for the one whose calendar it is. */
export const bookingCalendar = (
  booking: BookingDetail,
  { title, url }: { title: string; url: string },
): string =>
  calendarFile({
    bookingId: booking.id,
    sequence: booking.sequence,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    title,
    description:
      booking.place !== 'onsite' && booking.placeDetails
        ? `${booking.placeDetails}\n\n${url}`
        : url,
    location: booking.placeDetails,
    canceled: booking.status === 'canceled',
    now: new Date(),
  });

/** What happens to what was paid for a cancelled meeting; null when nothing was. */
function moneyOf(booking: BookingDetail): 'refunded' | 'returned' | 'kept' | null {
  if (booking.canceledBy === 'refund') return null;
  if (booking.refundDue) return booking.price.amount > 0 ? 'refunded' : null;
  if (booking.packageId) return booking.position ? 'kept' : 'returned';
  return booking.orderId ? 'kept' : null;
}

/** Google and Zoom follow every change of a meeting (ADR 0059). Apart from the emails, so neither repeats the other. */
export function bookingCalendarModule({
  calendars,
  events,
}: {
  calendars: () => CalendarDeps;
  events: () => Promise<EventBus>;
}): ModuleDefinition {
  const follow = async ({ bookingId }: { bookingId: string }, context: TenantContext) =>
    syncMeeting(context, calendars(), await events(), { bookingId });
  return defineModule({
    id: 'booking-calendar',
    version: '1.0.0',
    dependsOn: ['booking'],
    listens: [
      on(bookingConfirmed, 'job', follow),
      on(bookingChanged, 'job', follow),
      on(bookingCanceled, 'job', follow),
      on(bookingSyncDue, 'job', follow),
    ],
  });
}

/** News of a meeting whose link Google or Zoom makes waits for it: `bookingLinked` tells it then. */
const waitsForLink = ({ place }: BookingDetail) => serviceOf(place) !== null;

/** The meeting while it is certain. */
async function certain(context: TenantContext, bookingId: string): Promise<BookingDetail | null> {
  const booking = await getBooking(context, bookingId);
  return booking?.status === 'confirmed' ? booking : null;
}

/** The emails about meetings to their clients (D6), in the platform's brand. A failed send is retried. */
export function bookingNoticeModule({
  auth,
}: {
  auth: () => Pick<Auth, 'sendToStudent'>;
}): ModuleDefinition {
  const tellClient = async (
    context: TenantContext,
    kind: 'confirmed' | 'time' | 'place' | 'link' | 'reminder',
    booking: BookingDetail,
  ) => {
    if (!booking.userId) return;
    await auth().sendToStudent({
      organizationId: context.tenantId,
      userId: booking.userId,
      brand: await studentBrand(context),
      build: ({ origin, ...recipient }) => {
        const url = `${origin}/learn/bookings`;
        const title = `${booking.typeName} · ${recipient.brand.platform}`;
        return bookingEmail(kind, {
          ...recipient,
          name: booking.client.name,
          meeting: meetingOf(booking, booking.client.timeZone),
          cancelHours: booking.cancelHours,
          position: booking.position,
          url,
          calendar: bookingCalendar(booking, { title, url }),
        });
      },
    });
  };
  return defineModule({
    id: 'booking-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'booking'],
    listens: [
      on(bookingConfirmed, 'job', async ({ bookingId }, context) => {
        const booking = await certain(context, bookingId);
        if (booking && !waitsForLink(booking)) await tellClient(context, 'confirmed', booking);
      }),
      on(bookingLinked, 'job', async ({ bookingId, what }, context) => {
        const booking = await certain(context, bookingId);
        if (booking) await tellClient(context, what, booking);
      }),
      on(bookingChanged, 'job', async ({ bookingId, what }, context) => {
        const booking = await certain(context, bookingId);
        if (!booking || (what === 'place' && waitsForLink(booking))) return;
        await tellClient(context, what, booking);
      }),
      on(bookingReminderDue, 'job', async ({ bookingId, startsAt }, context) => {
        const booking = await certain(context, bookingId);
        // Moved since: the new time has its own reminder.
        if (booking?.startsAt.toISOString() !== startsAt || booking.startsAt <= new Date()) return;
        await tellClient(context, 'reminder', booking);
      }),
      on(bookingCanceled, 'job', async ({ bookingId }, context) => {
        const booking = await getBooking(context, bookingId);
        const by = booking?.canceledBy;
        if (!booking?.userId || !by || by === 'account') return;
        await auth().sendToStudent({
          organizationId: context.tenantId,
          userId: booking.userId,
          brand: await studentBrand(context),
          build: ({ origin, ...recipient }) => {
            const url = `${origin}/booking`;
            const title = `${booking.typeName} · ${recipient.brand.platform}`;
            return bookingCanceledEmail({
              ...recipient,
              name: booking.client.name,
              meeting: meetingOf(booking, booking.client.timeZone),
              by,
              reason: booking.cancelReason,
              money: moneyOf(booking),
              url,
              // Never confirmed, so in nobody's calendar.
              calendar: by === 'late' ? null : bookingCalendar(booking, { title, url }),
            });
          },
        });
      }),
    ],
  });
}

/**
 * The emails about meetings to the people who run the platform (D6), apart from the clients' so that a retry of one
 * never repeats the other. The team knows of its own changes.
 */
export function bookingTeamNoticeModule({
  auth,
}: {
  auth: () => Pick<Auth, 'sendToTeam'>;
}): ModuleDefinition {
  const tellTeam = async (
    context: TenantContext,
    kind: 'new' | 'moved' | 'canceled',
    booking: BookingDetail,
  ) => {
    const timeZone = await platformTimeZone(context);
    const { client, typeName } = booking;
    await auth().sendToTeam({
      organizationId: context.tenantId,
      build: ({ origin, ...recipient }) => {
        const url = `${origin}/admin/bookings`;
        const title = client.name ? `${typeName}: ${client.name}` : typeName;
        return teamBookingEmail(kind, {
          ...recipient,
          client: client.name ? client : null,
          meeting: meetingOf(booking, timeZone),
          linkMissing: booking.linkMissing,
          answered: kind === 'new' && booking.answer !== '',
          refunded: kind === 'canceled' && moneyOf(booking) === 'refunded',
          url,
          calendar: bookingCalendar(booking, { title, url }),
        });
      },
    });
  };
  return defineModule({
    id: 'booking-team-notice',
    version: '1.0.0',
    dependsOn: ['organization', 'booking'],
    listens: [
      on(bookingConfirmed, 'job', async ({ bookingId }, context) => {
        const booking = await certain(context, bookingId);
        if (booking && !waitsForLink(booking)) await tellTeam(context, 'new', booking);
      }),
      on(bookingLinked, 'job', async ({ bookingId, what }, context) => {
        const booking = what === 'confirmed' ? await certain(context, bookingId) : null;
        if (booking) await tellTeam(context, 'new', booking);
      }),
      on(bookingChanged, 'job', async ({ bookingId, by }, context) => {
        const booking = by === 'client' ? await certain(context, bookingId) : null;
        if (booking) await tellTeam(context, 'moved', booking);
      }),
      on(bookingCanceled, 'job', async ({ bookingId }, context) => {
        const booking = await getBooking(context, bookingId);
        if (booking?.canceledBy === 'client' || booking?.canceledBy === 'account') {
          await tellTeam(context, 'canceled', booking);
        }
      }),
    ],
  });
}

/** Sets the meetings a product gives, of a type the platform has (`invalid-item` otherwise). */
export async function saveProductMeetings(
  context: TenantContext,
  productId: string,
  meetings: ProductMeetings,
): Promise<void> {
  if (!(await getMeetingType(context, meetings.typeId))) throw new ProductError('invalid-item');
  await setProductMeetings(context, productId, meetings);
}

/** Deletes a meeting type that nobody booked and no product sells (`in-use` otherwise). */
export async function removeMeetingType(context: TenantContext, id: string): Promise<void> {
  if (await sellsMeetingsOf(context, id)) throw new BookingError('in-use');
  await deleteMeetingType(context, id);
}
