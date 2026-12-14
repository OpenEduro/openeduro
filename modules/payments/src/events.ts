import { defineEvent } from '@openeduro/platform';
import { z } from 'zod';

const order = z.object({ orderId: z.uuid() });

/** An order is paid (its first installment too): enrolments open its courses (PLAN 3, ADR 0030). */
export const orderPaid = defineEvent('payments.order-paid', order);

/**
 * An order was refunded, wholly or in part (each refund that adds to its refunded amount, ADR 0033): a whole refund
 * closes its courses, and invoicing corrects the invoice by what was refunded.
 */
export const orderRefunded = defineEvent('payments.order-refunded', order);

/** An installment plan ended unpaid (Stripe gave up): its courses close. */
export const orderCanceled = defineEvent('payments.order-canceled', order);

/** A Stripe event arrived for the platform; the module reads it from Stripe and handles it in the background. */
export const stripeEventReceived = defineEvent(
  'payments.stripe-event-received',
  z.object({ eventId: z.uuid() }),
);
