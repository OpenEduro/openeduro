import { randomUUID } from 'node:crypto';
import {
  consentsModule,
  exportConsents,
  getLegalLinks,
  marketingUserIds,
} from '@openeduro/consents';
import { withTenant } from '@openeduro/db';
import { filesModule } from '@openeduro/files';
import { testStorage } from '@openeduro/files/testing';
import { organizationModule } from '@openeduro/organization';
import { createPage, pagesModule, publishPage, unpublishPage } from '@openeduro/pages';
import { PaymentOrder, paymentsModule, type PaymentDeps } from '@openeduro/payments';
import { createRegistry, usageGate, type TenantContext } from '@openeduro/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { legalSettings, recordCheckoutConsents, saveLegalSettings } from '../src/consents';
import { createPlatformTestDatabase, type PlatformTestDatabase } from './harness';

// ADR 0042: the creator's legal links and what buyers agree to at the checkout.

let db: PlatformTestDatabase;
const usage = usageGate(createRegistry([]));
const bus = { emit: () => Promise.resolve(), close: () => Promise.resolve() };

beforeAll(async () => {
  db = await createPlatformTestDatabase([
    filesModule({ storage: testStorage }),
    organizationModule,
    pagesModule,
    paymentsModule({ deps: () => ({}) as PaymentDeps, events: () => Promise.resolve(bus) }),
    consentsModule,
  ]);
});
afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));

describe('the legal links', () => {
  it('takes only published pages of the platform, and notices one taken down later', async () => {
    const tenant = randomUUID();
    const addresses = { terms: '/regulamin', privacy: 'https://anna.pl/rodo' };
    const page = await inTenant(tenant, (ctx) =>
      createPage(ctx, usage, {
        name: 'Regulamin',
        path: '/regulamin',
        template: 'blank',
        language: 'pl',
      }),
    );
    expect(await inTenant(tenant, (ctx) => saveLegalSettings(ctx, addresses))).toEqual(['terms']);
    expect(await inTenant(tenant, getLegalLinks)).toEqual({ terms: null, privacy: null });

    await inTenant(tenant, (ctx) => publishPage(ctx, page));
    expect(await inTenant(tenant, (ctx) => saveLegalSettings(ctx, addresses))).toEqual([]);
    expect(await inTenant(tenant, legalSettings)).toEqual({ addresses, unpublished: [] });

    await inTenant(tenant, (ctx) => unpublishPage(ctx, page));
    expect((await inTenant(tenant, legalSettings)).unpublished).toEqual(['terms']);
  });
});

describe('consents at the checkout', () => {
  const links = [{ document: 'terms' as const, url: 'https://anna.pl/regulamin' }];
  const buy = (tenantId: string, userId: string, marketing: string | null, paid = false) =>
    inTenant(tenantId, async (ctx) => {
      const order = ctx.em.create(PaymentOrder, {
        tenantId,
        number: Math.floor(Math.random() * 1_000_000),
        status: paid ? 'paid' : 'pending',
        currency: 'PLN',
        total: 100,
        refunded: 0,
        installments: 1,
        paidInstallments: 0,
        buyerUserId: userId,
        buyerEmail: 'k@example.com',
        buyerName: 'Kursant',
        checkoutSessionId: null,
        subscriptionId: null,
        couponCode: null,
        method: null,
        paidAt: paid ? new Date() : null,
        endedAt: null,
        overdueSince: null,
      });
      await ctx.em.flush();
      await recordCheckoutConsents(ctx, bus, {
        userId,
        orderId: order.id,
        locale: 'pl',
        texts: { terms: 'Akceptuję', withdrawal: 'Od razu', marketing },
        links,
      });
      return order.id;
    });

  it('keeps what was ticked with the order; only the terms name documents', async () => {
    const tenant = randomUUID();
    const userId = randomUUID();
    const orderId = await buy(tenant, userId, 'Oferty');
    const rows = await inTenant(tenant, (ctx) => exportConsents(ctx));
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.orderId === orderId && row.source === 'checkout')).toBe(true);
    expect(rows.filter((row) => row.links.length > 0).map((row) => row.kind)).toEqual(['terms']);
  });

  it('takes the marketing consent back when an unpaid purchase starts again without it', async () => {
    const tenant = randomUUID();
    const [unpaid, paid] = [randomUUID(), randomUUID()];
    await buy(tenant, unpaid, 'Oferty');
    await buy(tenant, unpaid, null);
    // A paid order's consent is the person's own: a later purchase without the tick changes nothing.
    await buy(tenant, paid, 'Oferty', true);
    await buy(tenant, paid, null);
    expect(await inTenant(tenant, marketingUserIds)).toEqual([paid]);

    // Ticked on an abandoned order, then on a paid one: the consent belongs to the paid order.
    const both = randomUUID();
    await buy(tenant, both, 'Oferty');
    await buy(tenant, both, 'Oferty', true);
    await buy(tenant, both, null);
    expect(await inTenant(tenant, marketingUserIds)).toContain(both);
  });
});
