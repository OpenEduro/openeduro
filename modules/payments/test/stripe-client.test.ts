import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutRequest, StripeScope } from '../src/gateway';
import { createStripeGateway, StripeRefused } from '../src/index';

const SCOPE: StripeScope = { mode: 'keys', secretKey: 'sk_test_51AnnaSecret' };
const REQUEST: CheckoutRequest = {
  orderId: 'order-1',
  tenantId: 'tenant-1',
  currency: 'PLN',
  email: 'buyer@example.com',
  name: 'Course',
  amount: 10_000,
  items: [{ name: 'Course', amount: 10_000 }],
  installments: null,
  methods: ['card', 'blik'],
  returnUrl: 'http://localhost:3000/thank-you',
};

let server: Server;
let apiUrl: string;
let sent: URLSearchParams[];
let answer: { status: number; body: unknown };

beforeEach(async () => {
  sent = [];
  answer = {
    status: 200,
    body: { id: 'cs_test_1', object: 'checkout.session', status: 'open', client_secret: 'secret' },
  };
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      sent.push(new URLSearchParams(body));
      response.writeHead(answer.status, {
        'content-type': 'application/json',
        'request-id': 'req_1',
      });
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((resolve) => server.close(resolve));
});

const methodsSent = (params: URLSearchParams | undefined, name: string) =>
  [...(params ?? [])].filter(([key]) => key.startsWith(`${name}[`)).map(([, value]) => value);

describe('the Stripe gateway’s checkout', () => {
  it.each([
    { plan: 'at once', installments: null, methods: ['card', 'blik'] as const },
    {
      plan: 'in installments',
      installments: { count: 3, first: 3334, rest: 3333 },
      methods: ['card'] as const,
    },
  ])('limits the methods as Stripe’s API now asks ($plan)', async ({ installments, methods }) => {
    const gateway = createStripeGateway({ platformSecretKey: null, apiUrl });
    const session = await gateway.createCheckout(SCOPE, { ...REQUEST, installments, methods });

    expect(session.clientSecret).toBe('secret');
    expect(methodsSent(sent[0], 'allowed_payment_method_types')).toEqual([...methods]);
    // Removed from the API in 2026-09-30.endive: Stripe refuses every checkout that sends it.
    expect(methodsSent(sent[0], 'payment_method_types')).toEqual([]);
  });

  it('logs why Stripe refused, without its message: that may quote the buyer’s data', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer = {
      status: 400,
      body: {
        error: {
          type: 'invalid_request_error',
          code: 'email_invalid',
          param: 'customer_email',
          message: 'Invalid email address: buyer@example.com',
        },
      },
    };
    const gateway = createStripeGateway({ platformSecretKey: null, apiUrl });

    await expect(gateway.createCheckout(SCOPE, REQUEST)).rejects.toBeInstanceOf(StripeRefused);
    expect(log).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(log.mock.calls[0]);
    expect(line).toContain('email_invalid');
    expect(line).toContain('customer_email');
    expect(line).toContain('req_1');
    expect(line).not.toContain('buyer@example.com');
    expect(line).not.toContain('sk_test');
  });
});

describe('the Stripe gateway’s refunds (ADR 0045)', () => {
  it.each([
    ['succeeded', 'succeeded'],
    ['pending', 'pending'],
    ['requires_action', 'pending'],
    ['failed', 'failed'],
    ['canceled', 'failed'],
  ])('reads a refund that is %s as %s', async (status, expected) => {
    answer = {
      status: 200,
      body: { id: 're_1', object: 'refund', amount: 500, payment_intent: 'pi_1', status },
    };
    const gateway = createStripeGateway({ platformSecretKey: null, apiUrl });
    expect(await gateway.retrieveRefund(SCOPE, 're_1')).toEqual({
      id: 're_1',
      paymentIntentId: 'pi_1',
      amount: 500,
      status: expected,
    });
  });

  it('lists a payment’s refunds, the earliest first', async () => {
    const refund = (id: string) => ({
      id,
      object: 'refund',
      amount: 500,
      payment_intent: 'pi_1',
      status: 'succeeded',
    });
    answer = {
      status: 200,
      body: { object: 'list', has_more: false, data: [refund('re_2'), refund('re_1')] },
    };
    const gateway = createStripeGateway({ platformSecretKey: null, apiUrl });
    const refunds = await gateway.listRefunds(SCOPE, 'pi_1');
    expect(refunds.map(({ id }) => id)).toEqual(['re_1', 're_2']);
  });
});

describe('the Stripe gateway’s disputes (ADR 0048)', () => {
  const gateway = () => createStripeGateway({ platformSecretKey: null, apiUrl });
  const dispute = (status: string) => ({
    id: 'dp_1',
    object: 'dispute',
    amount: 4_900,
    created: 1_767_225_600,
    payment_intent: 'pi_1',
    balance_transactions: [] as { amount: number }[],
    status,
  });

  it.each([
    ['warning_needs_response', 'inquiry'],
    ['warning_under_review', 'inquiry'],
    ['warning_closed', 'closed'],
    ['needs_response', 'open'],
    ['under_review', 'open'],
    ['won', 'closed'],
    ['prevented', 'closed'],
    ['lost', 'lost'],
    // The money is with the buyer until an appeal is won.
    ['appeal_under_review', 'lost'],
    // Unknown to this version: shown, and no access closes.
    ['something_new', 'open'],
  ])('reads %s as %s', async (status, state) => {
    answer = { status: 200, body: dispute(status) };
    expect(await gateway().retrieveDispute(SCOPE, 'dp_1')).toEqual({
      id: 'dp_1',
      paymentIntentId: 'pi_1',
      amount: 4_900,
      state,
      createdAt: new Date(1_767_225_600_000),
    });
  });

  it('counts a prevented dispute as lost when its money left the account', async () => {
    const taken = { ...dispute('prevented'), balance_transactions: [{ amount: -4_900 }] };
    answer = { status: 200, body: taken };
    expect((await gateway().retrieveDispute(SCOPE, 'dp_1')).state).toBe('lost');
  });

  it('lists the disputes of a payment', async () => {
    answer = {
      status: 200,
      body: { object: 'list', has_more: false, url: '/v1/disputes', data: [dispute('lost')] },
    };
    expect(await gateway().listDisputes(SCOPE, 'pi_1')).toMatchObject([
      { id: 'dp_1', state: 'lost' },
    ]);
  });
});
