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

/** An installment plan ended unpaid: Stripe gave up, or the creator cancelled it (and may have left the access). */
export const orderCanceled = defineEvent('payments.order-canceled', order);

/**
 * An installment is unpaid (ADR 0039): the student is told. Queued at the first failure, and again for the reminder
 * before access is suspended; the listener asks `overdueNotice` what there is to say, if anything still is.
 */
export const installmentOverdue = defineEvent('payments.installment-overdue', order);

/**
 * What the order gives access to may have changed without a payment or a refund: an overdue installment was paid, its 14
 * days are over (queued for then), or a disputed payment was lost or won back (ADR 0048). Listeners read the order again.
 */
export const accessChanged = defineEvent('payments.access-changed', order);

/** A Stripe event arrived for the platform; the module reads it from Stripe and handles it in the background. */
export const stripeEventReceived = defineEvent(
  'payments.stripe-event-received',
  z.object({ eventId: z.uuid() }),
);
