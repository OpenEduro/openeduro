import { randomBytes, randomUUID } from 'node:crypto';
import type { Auth } from '@openeduro/auth';
import {
  book,
  Booking,
  bookingAnswerEnds,
  bookingHoldEnds,
  bookingModule,
  bookingReminderDue,
  bookingSyncDue,
  cancelBooking,
  connectGoogle,
  createMeetingType,
  freeMeetingStarts,
  getBooking,
  getMeetingType,
  googleAuthorization,
  moveBooking,
  saveAvailability,
  studentPackages,
  type BookInput,
  type CalendarDeps,
} from '@openeduro/booking';
import { createFakeServices, type FakeServices } from '@openeduro/booking/testing';
import { couponsModule, createCoupon } from '@openeduro/coupons';
import { coursesModule } from '@openeduro/courses';
import { withTenant } from '@openeduro/db';
import type { EmailMessage } from '@openeduro/email';
import { enrolmentsModule } from '@openeduro/enrolments';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { invoicingModule, type InvoicingDeps } from '@openeduro/invoicing';
import { organizationModule } from '@openeduro/organization';
import {
  accessChanged,
  connectStripe,
  getOrder,
  handleStripeEvent,
  paymentsModule,
  receiveStripeEvent,
  refreshPaymentAccount,
  refundOrder,
  startCheckout,
  PaymentOrder,
  StripeUnreachable,
  type PaymentDeps,
} from '@openeduro/payments';
import { fakeStripe, type FakeStripe } from '@openeduro/payments/testing';
import {
  createRegistry,
  createSecretBox,
  usageGate,
  type EventBus,
  type TenantContext,
} from '@openeduro/platform';
import {
  createProduct,
  grantProductAccess,
  productsModule,
  setBundleItems,
  setProductStatus,
} from '@openeduro/products';
import { videoModule, type VideoDeps } from '@openeduro/video';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bookingCalendarModule,
  bookingNoticeModule,
  bookingPaymentModule,
  bookingSale,
  bookingTeamNoticeModule,
  removeMeetingType,
  saveProductMeetings,
  startBookingCheckout,
} from '../src/booking';
import { saleItems } from '../src/catalog';
import { endStudentAccess } from '../src/student-access';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0058: meetings paid for with orders and packages, given back when cancelled, and their emails.

let db: PlatformTestDatabase;
let stripe: FakeStripe;
let deps: PaymentDeps;
let services: FakeServices;
let calendars: CalendarDeps;
const box = createSecretBox(randomBytes(32));
const usage = usageGate(createRegistry([]));
const RETURN = 'https://anna.example.com/thank-you';
const TIME_ZONE = 'Europe/Warsaw';
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

interface Queued {
  tenantId: string;
  name: string;
  payload: unknown;
  startAfter: Date | undefined;
}
let queue: Queued[] = [];
const bus: EventBus = {
  emit: (context, event, payload, options) => {
    const { tenantId } = context;
    queue.push({ tenantId, name: event.name, payload, startAfter: options?.startAfter });
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};

let toClient: EmailMessage[] = [];
let toTeam: EmailMessage[] = [];
/** People whose accounts are gone. */
const left = new Set<string>();
const auth = {
  memberRole: (_tenantId: string, userId: string) =>
    Promise.resolve(left.has(userId) ? null : 'student'),
  sendToStudent: ({ build }: Parameters<Auth['sendToStudent']>[0]) => {
    const recipient = {
      locale: 'pl' as const,
      to: 'ola@example.com',
      name: 'Ola',
      origin: 'https://anna.example.com',
      brand: { platform: 'Akademia Anny', color: '#C2410C', seller: null },
    };
    toClient.push(build(recipient));
    return Promise.resolve(true);
  },
  sendToTeam: ({ build }: Parameters<Auth['sendToTeam']>[0]) => {
    const origin = 'https://app.example.com';
    toTeam.push(build({ locale: 'pl', to: 'anna@example.com', platform: 'Akademia Anny', origin }));
    return Promise.resolve();
  },
} as unknown as Auth;

beforeAll(async () => {
  const events = () => Promise.resolve(bus);
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    videoModule({ deps: () => ({}) as VideoDeps }),
    organizationModule,
    coursesModule,
    enrolmentsModule,
    productsModule,
    couponsModule,
    paymentsModule({ deps: () => deps, events }),
    invoicingModule({ deps: () => ({}) as InvoicingDeps, events }),
    bookingModule,
    bookingPaymentModule({ auth: () => auth, payments: () => deps, events }),
    bookingCalendarModule({ calendars: () => calendars, events }),
    bookingNoticeModule({ auth: () => auth }),
    bookingTeamNoticeModule({ auth: () => auth }),
  ]);
});

beforeEach(() => {
  stripe = fakeStripe();
  deps = { gateway: stripe, box, connect: true };
  services = createFakeServices();
  const { google, zoom } = services;
  calendars = { box, google, zoom, origin: 'https://app.example.com' };
  queue = [];
  toClient = [];
  toTeam = [];
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'done',
    (error: unknown) => (error as { code?: string }).code ?? error,
  );

/** Runs the bookings' jobs of what was emitted, and of what they emit, as the worker does; later ones stay queued. */
async function work(): Promise<void> {
  for (;;) {
    const index = queue.findIndex(({ startAfter }) => !startAfter);
    const [job] = index < 0 ? [] : queue.splice(index, 1);
    if (!job) return;
    await handle(job);
  }
}
async function handle({ tenantId, name, payload }: Omit<Queued, 'startAfter'>): Promise<void> {
  const jobs = db.registry
    .listenersOf(name)
    .filter(({ moduleId }) => moduleId.startsWith('booking-'));
  for (const { listener } of jobs) {
    await inTenant(tenantId, (ctx) => listener.handle(payload, ctx));
  }
}

/** A platform that takes payments and meetings: free ones, and paid ones for 350 zł. */
async function platform() {
  const tenant = randomUUID();
  const TYPE = {
    minutes: 60,
    bufferMinutes: 0,
    noticeHours: 0,
    cancelHours: 24,
    place: 'online',
    placeDetails: 'https://meet.example.com/anna',
    question: 'O czym porozmawiamy?',
  } as const;
  const types = await inTenant(tenant, async (ctx) => {
    await connectStripe(ctx, deps, { email: null, returnUrl: RETURN, refreshUrl: RETURN });
    await saveAvailability(ctx, {
      revision: 0,
      weekly: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from: '06:00', to: '22:00' })),
      daysOff: [],
    });
    const price = (amount: number) => ({ amount, currency: 'PLN' as const });
    return {
      free: await createMeetingType(ctx, { ...TYPE, name: 'Rozmowa', price: price(0) }),
      paid: await createMeetingType(ctx, { ...TYPE, name: 'Konsultacja', price: price(35_000) }),
    };
  });
  stripe.setAccount([...stripe.accounts.keys()].at(-1) ?? '');
  await inTenant(tenant, (ctx) => refreshPaymentAccount(ctx, deps));
  return { tenant, ...types };
}
type Place = Awaited<ReturnType<typeof platform>>;

/** A free time at least `days` ahead. */
async function timeIn(p: Place, days: number): Promise<Date> {
  const starts = await inTenant(p.tenant, (ctx) =>
    freeMeetingStarts(ctx, {
      meeting: { minutes: 60, bufferMinutes: 0, noticeHours: days * 24 + 1 },
      timeZone: TIME_ZONE,
    }),
  );
  return starts[0] ?? new Date(0);
}

const person = () => ({
  userId: randomUUID(),
  name: 'Ola Nowak',
  email: 'ola@example.com',
  timeZone: TIME_ZONE,
});

async function reserve(p: Place, by: BookInput['by'], input: Partial<BookInput> = {}) {
  const startsAt = await timeIn(p, 3);
  return inTenant(p.tenant, (ctx) =>
    book(ctx, bus, {
      typeId: by === 'payment' || by === 'package' ? p.paid : p.free,
      startsAt,
      by,
      client: person(),
      answer: 'O pracy',
      timeZone: TIME_ZONE,
      ...input,
    }),
  );
}
const read = async (p: Place, id: string) => {
  const found = await inTenant(p.tenant, (ctx) => getBooking(ctx, id));
  if (!found) throw new Error('No such booking');
  return found;
};

const pay = (p: Place, token: string | null, input: { couponCode?: string; now?: Date } = {}) =>
  inTenant(p.tenant, (ctx) =>
    startBookingCheckout(ctx, deps, bus, {
      token: token ?? '',
      userId: randomUUID(),
      returnUrl: RETURN,
      ...input,
    }),
  );

/** Stripe delivers an event; the payments' job and the bookings' jobs handle it. */
async function deliver(p: Place, type: string, objectId: string): Promise<void> {
  const event = stripe.event(type, objectId);
  const received = await inTenant(p.tenant, (ctx) =>
    receiveStripeEvent(ctx, bus, { stripeEventId: event.id, type }),
  );
  if (received) await inTenant(p.tenant, (ctx) => handleStripeEvent(ctx, deps, bus, received));
  await work();
}
async function settle(p: Place, checkoutSessionId: string) {
  const paid = stripe.pay(checkoutSessionId);
  await deliver(p, 'checkout.session.completed', checkoutSessionId);
  return [...stripe.charges.values()].find(
    (charge) => charge.paymentIntentId === paid.paymentIntentId,
  );
}

describe('a paid meeting', () => {
  it('is certain once its order is paid, and both sides are told', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment');
    const started = await pay(p, token);
    expect(started.total).toBe(35_000);
    await settle(p, started.checkoutSessionId);
    expect(await read(p, bookingId)).toMatchObject({
      status: 'confirmed',
      orderId: started.orderId,
    });
    const order = await inTenant(p.tenant, (ctx) => getOrder(ctx, started.orderId));
    expect(order?.items).toMatchObject([
      { kind: 'booking', refId: bookingId, title: 'Konsultacja' },
    ]);
    expect(toClient.map(({ subject }) => subject)).toEqual([
      expect.stringMatching(/^Potwierdzone: Konsultacja, /),
    ]);
    expect(toClient[0]?.calendar).toContain('STATUS:CONFIRMED');
    expect(toTeam.map(({ subject }) => subject)).toEqual([
      expect.stringMatching(/^Nowe spotkanie: Ola Nowak, /),
    ]);
  });

  it('gives the money back when the team cancels it, and not when the client does it late', async () => {
    const p = await platform();
    const paidBooking = async (startsAt: Date) => {
      const { bookingId, token } = await reserve(p, 'payment', { startsAt });
      const started = await pay(p, token);
      const charge = await settle(p, started.checkoutSessionId);
      return { bookingId, charge, ...started };
    };
    const late = await paidBooking(await timeIn(p, 0));
    const byTeam = await paidBooking(await timeIn(p, 3));
    toClient = [];
    toTeam = [];
    const cancel = async (bookingId: string, by: 'client' | 'team') => {
      await inTenant(p.tenant, (ctx) => cancelBooking(ctx, bus, { bookingId, by }));
      await work();
    };
    await cancel(late.bookingId, 'client');
    expect(stripe.refunds).toEqual([]);
    expect(toClient.at(-1)?.text).toContain('opłata za spotkanie nie wraca');
    expect(toTeam).toHaveLength(1);
    await cancel(byTeam.bookingId, 'team');
    expect(stripe.refunds).toEqual([byTeam.charge?.paymentIntentId]);
    expect(toClient.at(-1)?.text).toContain('Zwracamy całą opłatę.');
    expect(toClient.at(-1)?.calendar).toContain('STATUS:CANCELLED');
    expect(toTeam).toHaveLength(1);
    // The refund's own event finds the meeting cancelled already, and says nothing more.
    await deliver(p, 'charge.refunded', byTeam.charge?.id ?? '');
    expect(toClient).toHaveLength(2);
  });

  it('is cancelled when its order is refunded', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment');
    const started = await pay(p, token);
    const charge = await settle(p, started.checkoutSessionId);
    await inTenant(p.tenant, (ctx) => refundOrder(ctx, deps, started.orderId));
    await deliver(p, 'charge.refunded', charge?.id ?? '');
    expect(await read(p, bookingId)).toMatchObject({ status: 'canceled', canceledBy: 'refund' });
    expect(stripe.refunds).toHaveLength(1);
  });

  it('takes a coupon, also one that leaves nothing to pay', async () => {
    const p = await platform();
    await inTenant(p.tenant, (ctx) =>
      createCoupon(ctx, {
        code: 'GRATIS',
        kind: 'percent',
        value: 100,
        appliesTo: 'all',
        startsAt: ago(60),
      }),
    );
    const { bookingId, token } = await reserve(p, 'payment');
    const sale = await inTenant(p.tenant, async (ctx) => {
      const booking = await getBooking(ctx, bookingId);
      return booking && bookingSale(ctx, booking, { couponCode: 'gratis' });
    });
    expect(sale).toMatchObject({ subtotal: 35_000, total: 0, installments: null });
    expect((await pay(p, token, { couponCode: 'gratis' })).paid).toBe(true);
    await work();
    expect((await read(p, bookingId)).status).toBe('confirmed');
    await inTenant(p.tenant, (ctx) => cancelBooking(ctx, bus, { bookingId, by: 'team' }));
    await work();
    expect(stripe.refunds).toEqual([]);
  });

  it('gives the money back for an order that no meeting is tied to', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment');
    const started = await pay(p, token);
    await inTenant(p.tenant, ({ em }) =>
      em.nativeUpdate(Booking, { id: bookingId }, { orderId: randomUUID() }),
    );
    const charge = await settle(p, started.checkoutSessionId);
    expect(stripe.refunds).toEqual([charge?.paymentIntentId]);
    expect((await read(p, bookingId)).status).toBe('held');
  });

  it('cannot be paid for once the time was given up', async () => {
    const p = await platform();
    const { token } = await reserve(p, 'payment', { now: ago(20) });
    expect(await codeOf(pay(p, token))).toBe('hold-ended');
    expect(await codeOf(pay(p, 'nope'))).toBe('hold-ended');
  });
});

describe('the end of a held time', () => {
  const end = (p: Place, bookingId: string) =>
    handle({ tenantId: p.tenant, name: bookingHoldEnds.name, payload: { bookingId } });

  it('closes the unpaid checkout at Stripe and frees the time', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment', { now: ago(20) });
    const first = await pay(p, token, { now: ago(19) });
    // Going back to the form starts a new order and ends the first one.
    const second = await pay(p, token, { now: ago(18) });
    const state = (id: string) => stripe.checkouts.get(id)?.view.status;
    expect(state(first.checkoutSessionId)).toBe('expired');
    await end(p, bookingId);
    expect(state(second.checkoutSessionId)).toBe('expired');
    expect((await read(p, bookingId)).status).toBe('expired');
    const order = await inTenant(p.tenant, (ctx) => getOrder(ctx, second.orderId));
    expect(order?.status).toBe('expired');
  });

  it('waits for a payment on its way', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment', { now: ago(20) });
    const started = await pay(p, token, { now: ago(19) });
    stripe.pay(started.checkoutSessionId);
    queue = [];
    await end(p, bookingId);
    expect((await read(p, bookingId)).status).toBe('held');
    expect(queue).toMatchObject([{ name: bookingHoldEnds.name, payload: { bookingId } }]);
    expect(await codeOf(pay(p, token, { now: ago(10) }))).toBe('conflict');
    await deliver(p, 'checkout.session.completed', started.checkoutSessionId);
    expect((await read(p, bookingId)).status).toBe('confirmed');
  });

  it('waits, and asks again, while Stripe does not answer', async () => {
    const p = await platform();
    const { bookingId, token } = await reserve(p, 'payment', { now: ago(20) });
    await pay(p, token, { now: ago(19) });
    queue = [];
    const { gateway } = deps;
    deps = {
      ...deps,
      gateway: { ...gateway, retrieveCheckout: () => Promise.reject(new StripeUnreachable()) },
    };
    await end(p, bookingId);
    expect((await read(p, bookingId)).status).toBe('held');
    expect(queue).toMatchObject([{ name: bookingHoldEnds.name, payload: { bookingId } }]);
  });

  it('forgets a free meeting nobody confirmed', async () => {
    const p = await platform();
    const { bookingId } = await reserve(p, 'email', { now: ago(31) });
    await end(p, bookingId);
    expect(await inTenant(p.tenant, (ctx) => getBooking(ctx, bookingId))).toBeNull();
  });
});

describe('packages of meetings', () => {
  const product = (p: Place, count: number) =>
    inTenant(p.tenant, async (ctx) => {
      const id = await createProduct(ctx, usage, {
        kind: 'meetings',
        title: `Pakiet ${count}`,
        slug: `pakiet-${randomUUID().slice(0, 8)}`,
        price: { amount: 90_000, currency: 'PLN', installments: 3 },
      });
      await saveProductMeetings(ctx, id, { typeId: p.paid, count });
      await setProductStatus(ctx, id, 'active');
      return id;
    });
  const packages = (p: Place, userId: string) =>
    inTenant(p.tenant, async (ctx) =>
      (await studentPackages(ctx, userId)).map(({ title, total, used }) => ({
        title,
        total,
        used,
      })),
    );
  const buy = async (
    p: Place,
    client: ReturnType<typeof person>,
    productId: string,
    installments = 1,
  ) => {
    const started = await inTenant(p.tenant, async (ctx) =>
      startCheckout(ctx, deps, {
        items: (await saleItems(ctx, [{ kind: 'product', id: productId }])).items,
        buyer: client,
        installments,
        returnUrl: RETURN,
      }),
    );
    return { ...started, charge: await settle(p, started.checkoutSessionId) };
  };

  it('come with every order, and leave with its refund and their upcoming meetings', async () => {
    const p = await platform();
    const client = person();
    const id = await product(p, 3);
    const first = await buy(p, client, id);
    await buy(p, client, id);
    const { bookingId } = await reserve(p, 'package', { client });
    await work();
    expect(await packages(p, client.userId)).toEqual([
      { title: 'Pakiet 3', total: 3, used: 1 },
      { title: 'Pakiet 3', total: 3, used: 0 },
    ]);
    expect(toClient.at(-1)?.text).toContain('Spotkanie 1 z 3 w pakiecie.');
    await inTenant(p.tenant, (ctx) => refundOrder(ctx, deps, first.orderId));
    await deliver(p, 'charge.refunded', first.charge?.id ?? '');
    expect(await packages(p, client.userId)).toHaveLength(1);
    expect(await read(p, bookingId)).toMatchObject({ status: 'canceled', canceledBy: 'refund' });
  });

  it('wait while an installment is unpaid for too long, and keep the meetings booked', async () => {
    const p = await platform();
    const client = person();
    const { orderId } = await buy(p, client, await product(p, 2), 3);
    const { bookingId } = await reserve(p, 'package', { client });
    const overdue = async (overdueSince: Date | null) => {
      await inTenant(p.tenant, ({ em }) =>
        em.nativeUpdate(PaymentOrder, { id: orderId }, { overdueSince }),
      );
      await handle({ tenantId: p.tenant, name: accessChanged.name, payload: { orderId } });
    };
    await overdue(ago(30 * 24 * 60));
    expect(await packages(p, client.userId)).toEqual([]);
    expect((await read(p, bookingId)).status).toBe('confirmed');
    await overdue(null);
    expect(await packages(p, client.userId)).toMatchObject([{ total: 2, used: 1 }]);
  });

  it('come in a bundle and by hand, every time, and the creator takes them back', async () => {
    const p = await platform();
    const client = person();
    const { userId } = client;
    const [one, two] = [await product(p, 1), await product(p, 2)];
    await inTenant(p.tenant, async (ctx) => {
      const bundle = await createProduct(ctx, usage, {
        kind: 'bundle',
        title: 'Zestaw',
        slug: 'zestaw',
      });
      await setBundleItems(ctx, bundle, [
        { kind: 'product', refId: one },
        { kind: 'product', refId: two },
      ]);
      await grantProductAccess(ctx, bus, { productId: bundle, userId });
    });
    await work();
    expect((await packages(p, userId)).map(({ total }) => total).sort()).toEqual([1, 2]);
    const give = (at: Date) =>
      inTenant(p.tenant, (ctx) => grantProductAccess(ctx, bus, { productId: two, userId }, at));
    await give(ago(2));
    await work();
    await give(ago(1));
    await work();
    expect(await packages(p, userId)).toHaveLength(4);
    await inTenant(p.tenant, (ctx) =>
      endStudentAccess(ctx, bus, { userId, target: { kind: 'product', refId: two } }),
    );
    expect(await packages(p, userId)).toHaveLength(2);
  });

  it('name a type of the platform, which then cannot be deleted', async () => {
    const [p, other] = [await platform(), await platform()];
    const id = await product(p, 2);
    await inTenant(p.tenant, async (ctx) => {
      const foreign = { typeId: other.paid, count: 2 };
      expect(await codeOf(saveProductMeetings(ctx, id, foreign))).toBe('invalid-item');
      expect(await codeOf(removeMeetingType(ctx, p.paid))).toBe('in-use');
      await removeMeetingType(ctx, p.free);
      expect(await getMeetingType(ctx, p.free)).toBeNull();
    });
  });
});

describe('emails about meetings', () => {
  it('tell of a move both ways, and remind only of the time that still holds', async () => {
    const p = await platform();
    const { bookingId } = await reserve(p, 'now');
    await work();
    const before = queue.find(({ name }) => name === bookingReminderDue.name);
    const startsAt = await timeIn(p, 5);
    await inTenant(p.tenant, (ctx) =>
      moveBooking(ctx, bus, { bookingId, startsAt, by: 'client', timeZone: TIME_ZONE }),
    );
    toClient = [];
    toTeam = [];
    await work();
    expect(toClient[0]?.subject).toMatch(/^Nowy termin: Rozmowa, /);
    expect(toClient[0]?.calendar).toContain('SEQUENCE:1');
    expect(toTeam[0]?.subject).toMatch(/^Przełożone spotkanie: /);
    if (before) await handle(before);
    expect(toClient).toHaveLength(1);
    const after = queue.filter(({ name }) => name === bookingReminderDue.name).at(-1);
    if (after) await handle(after);
    expect(toClient.at(-1)?.subject).toMatch(/^Przypomnienie: Rozmowa, /);
  });

  it('wait for the link Google makes, and go without it when Google stays silent', async () => {
    const p = await platform();
    const redirectUri = 'https://app.example.com/back';
    const { url, verifier } = googleAuthorization(calendars, { redirectUri });
    const back = (await services.handle(new Request(url))).headers.get('location') ?? '';
    const code = new URL(back).searchParams.get('code') ?? '';
    await connectGoogle((run) => inTenant(p.tenant, run), calendars, bus, {
      code,
      verifier,
      redirectUri,
    });
    const meet = await inTenant(p.tenant, (ctx) =>
      createMeetingType(ctx, {
        name: 'Meet',
        minutes: 60,
        price: { amount: 0, currency: 'PLN' },
        bufferMinutes: 0,
        noticeHours: 0,
        cancelHours: 24,
        place: 'meet',
        placeDetails: '',
        question: '',
      }),
    );
    await reserve(p, 'now', { typeId: meet });
    await work();
    const link = services.events()[0]?.meet ?? 'none';
    expect(toClient).toHaveLength(1);
    expect(toClient[0]?.text).toContain(`Dołącz w Google Meet: ${link}`);
    expect(toClient[0]?.calendar?.replaceAll('\r\n ', '')).toContain(`LOCATION:${link}`);
    expect(toTeam).toHaveLength(1);

    toClient = [];
    toTeam = [];
    services.failNext('/calendar/v3/calendars', 'network', 'network');
    const silent = await reserve(p, 'now', { typeId: meet, startsAt: await timeIn(p, 5) });
    const later = async () => {
      await work();
      const due = queue.findIndex(({ name }) => name === bookingSyncDue.name);
      const [job] = queue.splice(due, 1);
      if (job) await handle(job);
      await work();
    };
    await work();
    expect(toClient).toEqual([]);
    await later();
    expect(toClient.at(-1)?.text).toContain('Link do spotkania wyślemy w osobnym e-mailu.');
    expect(toTeam.at(-1)?.text).toContain('To spotkanie nie ma jeszcze linku');
    await later();
    expect(toClient).toHaveLength(2);
    expect(toClient.at(-1)?.subject).toMatch(/^Link do spotkania: Meet, /);
    expect(toClient.at(-1)?.text).toContain((await read(p, silent.bookingId)).placeDetails);
    expect(toTeam).toHaveLength(1);
  });

  it('keep the answer out of emails; its deletion waits for its day', async () => {
    const p = await platform();
    const { bookingId } = await reserve(p, 'now');
    await work();
    for (const { text } of [...toClient, ...toTeam]) expect(text).not.toContain('O pracy');
    const job = queue.find(({ name }) => name === bookingAnswerEnds.name);
    if (job) await handle(job);
    expect((await read(p, bookingId)).answer).toBe('O pracy');
  });
});
