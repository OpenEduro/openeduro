import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILT_IN_VAT_RATES,
  InvoicingBuyer,
  InvoicingConnection,
  InvoicingDocument,
  InvoicingSettings,
  InvoicingVatRate,
  addVatRate,
  billingOffer,
  connectInvoicing,
  createFakturowniaClient,
  deleteVatRate,
  disconnectInvoicing,
  getInvoicingSettings,
  getOrderBilling,
  orderBillings,
  saveInvoicingSettings,
  saveOrderBilling,
  type InvoicingDeps,
  type InvoicingSeller,
  type TenantTransactions,
} from '../src/index';
import { FAKE_CONNECTIONS, createFakeInvoicing, type FakeInvoicing } from '../src/testing';

// ADR 0033: the platform's invoicing service, its VAT settings and the buyers' billing data per order.

const SELLER: InvoicingSeller = { kind: 'company', vatStatus: 'active' };

let db: TestDatabase;
let services: FakeInvoicing;
let deps: InvoicingDeps;
const box = createSecretBox(randomBytes(32));

beforeAll(async () => {
  db = await createTestDatabase({
    entities: [
      InvoicingConnection,
      InvoicingSettings,
      InvoicingVatRate,
      InvoicingBuyer,
      InvoicingDocument,
    ],
  });
});

beforeEach(() => {
  services = createFakeInvoicing();
  deps = { box, clients: services.clients };
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
/** The platform's transactions, as the web opens them: a new one each time. */
const transactions =
  (tenantId: string): TenantTransactions =>
  (work) =>
    inTenant(tenantId, work);

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: { code?: string; fields?: readonly string[] }) => ({
      code: error.code,
      fields: error.fields,
    }),
  );

describe('the invoicing service connection', () => {
  it('starts with no service, VAT at 23% and the built-in rates', async () => {
    expect(await inTenant(randomUUID(), (ctx) => getInvoicingSettings(ctx))).toEqual({
      connection: null,
      defaultRate: '23',
      exemptionBasis: null,
      rates: BUILT_IN_VAT_RATES,
    });
  });

  it('checks the keys with the service, then keeps them sealed and never shows them', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);

    const settings = await inTenant(tenant, (ctx) => getInvoicingSettings(ctx));
    expect(settings.connection).toEqual({
      provider: 'fakturownia',
      account: 'akademia-anny',
      sandbox: false,
      verifiedAt: expect.any(Date),
    });
    expect(JSON.stringify(settings)).not.toContain(FAKE_CONNECTIONS.fakturownia.apiToken);
    expect(services.fakturownia.requests.map((request) => request.path)).toEqual([
      '/departments.json',
    ]);
    const row = await inTenant(tenant, ({ em }) => em.findOneOrFail(InvoicingConnection, {}));
    expect(row.credentials).not.toContain(FAKE_CONNECTIONS.fakturownia.apiToken);
    // Bound to its platform and service: a copy on another platform does not open.
    expect(() =>
      box.open(row.credentials, `invoicing-connection:${randomUUID()}:fakturownia`),
    ).toThrow();
    expect(
      JSON.parse(box.open(row.credentials, `invoicing-connection:${tenant}:fakturownia`)),
    ).toEqual({ apiToken: FAKE_CONNECTIONS.fakturownia.apiToken });
  });

  it('checks the keys with the service before any transaction is open, then saves them in a short one', async () => {
    const tenant = randomUUID();
    let open = 0;
    const counted: TenantTransactions = async (work) => {
      open += 1;
      try {
        return await inTenant(tenant, work);
      } finally {
        open -= 1;
      }
    };
    const during: number[] = [];
    const clients = {
      ...services.clients,
      fakturownia: createFakturowniaClient({
        fetch: (input, init) => {
          during.push(open);
          return services.fakturownia.fetch(input, init);
        },
      }),
    };
    await connectInvoicing(counted, { box, clients }, FAKE_CONNECTIONS.fakturownia);
    expect(during).toEqual([0]);
    expect((await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).connection).toMatchObject({
      provider: 'fakturownia',
    });
  });

  it('refuses keys the service does not accept, or when it does not answer, and keeps nothing', async () => {
    const tenant = randomUUID();
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          ...FAKE_CONNECTIONS.fakturownia,
          apiToken: 'wrong-token-1',
        }),
      ),
    ).toEqual({ code: 'invalid-credentials', fields: [] });
    services.infakt.failNext('network');
    expect(
      await codeOf(connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.infakt)),
    ).toEqual({ code: 'unreachable', fields: [] });
    expect(await inTenant(tenant, ({ em }) => em.count(InvoicingConnection, {}))).toBe(0);
  });

  it('asks for every key the first time; keys left empty later keep the saved ones', async () => {
    const tenant = randomUUID();
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          ...FAKE_CONNECTIONS.wfirma,
          secretKey: '',
          appKey: '',
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['secretKey', 'appKey'] });

    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.wfirma);
    await connectInvoicing(transactions(tenant), deps, {
      ...FAKE_CONNECTIONS.wfirma,
      accessKey: '',
      secretKey: '',
      appKey: '',
    });
    expect(services.wfirma.requests.at(-1)?.headers).toMatchObject({
      accesskey: FAKE_CONNECTIONS.wfirma.accessKey,
      secretkey: FAKE_CONNECTIONS.wfirma.secretKey,
      appkey: FAKE_CONNECTIONS.wfirma.appKey,
    });

    // Another service needs its own keys.
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          provider: 'infakt',
          apiKey: '',
          sandbox: true,
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['apiKey'] });
    await connectInvoicing(transactions(tenant), deps, {
      ...FAKE_CONNECTIONS.infakt,
      sandbox: true,
    });
    expect((await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).connection).toMatchObject({
      provider: 'infakt',
      account: null,
      sandbox: true,
    });
  });

  it('asks for the keys again when the account changes: saved keys never go to another account', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          ...FAKE_CONNECTIONS.fakturownia,
          prefix: 'inna-firma',
          apiToken: '',
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['apiToken'] });

    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.infakt);
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          provider: 'infakt',
          apiKey: '',
          sandbox: true,
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['apiKey'] });

    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.wfirma);
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), deps, {
          ...FAKE_CONNECTIONS.wfirma,
          companyId: '4712',
          accessKey: '',
          secretKey: '',
          appKey: '',
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['accessKey', 'secretKey', 'appKey'] });

    // No saved key was ever sent to another account.
    expect(
      services.fakturownia.requests.filter(
        (request) => request.host !== 'akademia-anny.fakturownia.pl',
      ),
    ).toEqual([]);
    expect(services.infakt.requests.map((request) => request.host)).toEqual(['api.infakt.pl']);
    expect(services.wfirma.requests.map((request) => request.query.company_id)).toEqual(['4711']);
  });

  it('treats keys that no longer open (another ENCRYPTION_KEY) as missing', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    const rotated = { ...deps, box: createSecretBox(randomBytes(32)) };
    expect(
      await codeOf(
        connectInvoicing(transactions(tenant), rotated, {
          ...FAKE_CONNECTIONS.fakturownia,
          apiToken: '',
        }),
      ),
    ).toEqual({ code: 'credentials-required', fields: ['apiToken'] });
  });

  it('disconnects the service: its keys are deleted', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.infakt);
    await inTenant(tenant, (ctx) => disconnectInvoicing(ctx));
    expect((await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).connection).toBeNull();
    expect(await inTenant(tenant, ({ em }) => em.count(InvoicingConnection, {}))).toBe(0);
  });
});

describe('VAT settings', () => {
  it('saves the default rate and the exemption basis; the rate must exist', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, (ctx) =>
      saveInvoicingSettings(ctx, { defaultRate: 'zw', exemptionBasis: 'art43' }),
    );
    expect(await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).toMatchObject({
      defaultRate: 'zw',
      exemptionBasis: 'art43',
    });
    expect(
      await codeOf(
        inTenant(tenant, (ctx) =>
          saveInvoicingSettings(ctx, { defaultRate: '7', exemptionBasis: null }),
        ),
      ),
    ).toMatchObject({ code: 'unknown-rate' });
  });

  it('adds custom rates after the built-in ones, each code once; the default and built-ins stay', async () => {
    const tenant = randomUUID();
    expect(await inTenant(tenant, (ctx) => addVatRate(ctx, { code: '7', percent: 7 }))).toEqual({
      code: '7',
      percent: 7,
      builtIn: false,
    });
    await inTenant(tenant, (ctx) => addVatRate(ctx, { code: '8.5', percent: 8.5 }));
    expect((await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).rates).toEqual([
      ...BUILT_IN_VAT_RATES,
      { code: '7', percent: 7, builtIn: false },
      { code: '8.5', percent: 8.5, builtIn: false },
    ]);
    for (const code of ['7', '23', 'ZW']) {
      expect(
        await codeOf(inTenant(tenant, (ctx) => addVatRate(ctx, { code, percent: 1 }))),
      ).toMatchObject({ code: 'rate-exists' });
    }

    await inTenant(tenant, (ctx) =>
      saveInvoicingSettings(ctx, { defaultRate: '8.5', exemptionBasis: null }),
    );
    expect(await codeOf(inTenant(tenant, (ctx) => deleteVatRate(ctx, '8.5')))).toMatchObject({
      code: 'rate-in-use',
    });
    expect(await codeOf(inTenant(tenant, (ctx) => deleteVatRate(ctx, '23')))).toMatchObject({
      code: 'unknown-rate',
    });
    await inTenant(tenant, (ctx) => deleteVatRate(ctx, '7'));
    expect(
      (await inTenant(tenant, (ctx) => getInvoicingSettings(ctx))).rates.map((rate) => rate.code),
    ).toEqual(['23', '8', '5', '0', 'zw', '8.5']);
  });

  it('keeps at most 20 custom rates', async () => {
    const tenant = randomUUID();
    for (let index = 1; index <= 20; index += 1) {
      await inTenant(tenant, (ctx) => addVatRate(ctx, { code: `c${index}`, percent: index }));
    }
    expect(
      await codeOf(inTenant(tenant, (ctx) => addVatRate(ctx, { code: 'c21', percent: 21 }))),
    ).toMatchObject({ code: 'too-many-rates' });
  });
});

describe('the buyer’s billing data per order', () => {
  /** A platform whose checkout offers invoices: a service connected. */
  async function offering(): Promise<string> {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    return tenant;
  }

  const company = {
    kind: 'company' as const,
    name: 'Firma Szkoleniowa Sp. z o.o.',
    taxId: '526-000-12-46',
    street: 'Prosta 1',
    postalCode: '00-001',
    city: 'Warszawa',
  };

  it('keeps what the checkout sent for the order, once per order', async () => {
    const tenant = await offering();
    const orderId = randomUUID();
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, company, SELLER));
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, orderId))).toEqual({
      ...company,
      taxId: '5260001246',
      country: 'PL',
    });

    // The buyer came back to the checkout and changed their mind.
    await inTenant(tenant, (ctx) =>
      saveOrderBilling(ctx, orderId, { kind: 'person', wantsInvoice: false }, SELLER),
    );
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, orderId))).toEqual({
      kind: 'person',
      wantsInvoice: false,
    });
    expect(await inTenant(tenant, ({ em }) => em.count(InvoicingBuyer, {}))).toBe(1);
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, randomUUID()))).toBeNull();
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, 'not-an-id'))).toBeNull();
  });

  it('reads the billing data of many orders at once, for the CSV', async () => {
    const tenant = await offering();
    const [first, second] = [randomUUID(), randomUUID()];
    await inTenant(tenant, (ctx) => saveOrderBilling(ctx, first, company, SELLER));
    const billings = await inTenant(tenant, (ctx) => orderBillings(ctx, [first, second]));
    expect(billings.get(first)).toMatchObject({ kind: 'company', taxId: '5260001246' });
    expect(billings.has(second)).toBe(false);
  });

  it('refuses invalid data and a change once the order has a document', async () => {
    const tenant = await offering();
    const orderId = randomUUID();
    await expect(
      inTenant(tenant, (ctx) =>
        saveOrderBilling(ctx, orderId, { ...company, taxId: '123' }, SELLER),
      ),
    ).rejects.toThrow();
    await inTenant(tenant, async ({ em }) => {
      em.create(InvoicingDocument, {
        tenantId: tenant,
        orderId,
        sequence: 0,
        kind: 'invoice',
        provider: 'fakturownia',
        status: 'issued',
        amount: 100,
        currency: 'PLN',
        content: {},
      });
      await em.flush();
    });
    expect(
      await codeOf(inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, company, SELLER))),
    ).toMatchObject({ code: 'already-invoiced' });
  });
});

describe('what the checkout offers, decided by the module', () => {
  const UNREGISTERED: InvoicingSeller = { kind: 'private', vatStatus: 'exempt' };
  const company = {
    kind: 'company' as const,
    name: 'Firma Szkoleniowa Sp. z o.o.',
    taxId: '5260001246',
    street: 'Prosta 1',
    postalCode: '00-001',
    city: 'Warszawa',
  };

  it('tells the checkout what it offers: invoices, bills or nothing, and the VAT its prices include', async () => {
    const tenant = randomUUID();
    const offer = (seller: InvoicingSeller | null) =>
      inTenant(tenant, (ctx) => billingOffer(ctx, seller));
    expect(await offer(SELLER)).toEqual({ documents: null, vatPercent: 23 });
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    expect(await offer(SELLER)).toEqual({ documents: 'invoice', vatPercent: 23 });
    expect(await offer(UNREGISTERED)).toEqual({ documents: 'bill', vatPercent: null });
    expect(await offer({ kind: 'sole_trader', vatStatus: 'exempt' })).toEqual({
      documents: 'invoice',
      vatPercent: null,
    });
    expect(await offer(null)).toEqual({ documents: null, vatPercent: null });
    await inTenant(tenant, (ctx) => addVatRate(ctx, { code: '8.5', percent: 8.5 }));
    await inTenant(tenant, (ctx) =>
      saveInvoicingSettings(ctx, { defaultRate: '8.5', exemptionBasis: null }),
    );
    expect(await offer(SELLER)).toEqual({ documents: 'invoice', vatPercent: 8.5 });
  });

  it('keeps no billing data where the checkout offers no document', async () => {
    const tenant = randomUUID();
    const orderId = randomUUID();
    expect(
      await inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, company, SELLER)),
    ).toEqual({ status: 'skipped', reason: 'no-connection' });
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    expect(await inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, company, null))).toEqual({
      status: 'skipped',
      reason: 'no-seller',
    });
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, orderId))).toBeNull();
    expect(
      await inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, company, SELLER)),
    ).toEqual({ status: 'saved' });
  });

  it('takes only a person’s data for an unregistered seller’s bills', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    const refused = randomUUID();
    expect(
      await codeOf(
        inTenant(tenant, (ctx) => saveOrderBilling(ctx, refused, company, UNREGISTERED)),
      ),
    ).toMatchObject({ code: 'person-only' });
    expect(await inTenant(tenant, (ctx) => getOrderBilling(ctx, refused))).toBeNull();

    const person = {
      kind: 'person' as const,
      wantsInvoice: true,
      name: 'Marta Nowak',
      street: 'Długa 5',
      postalCode: '30-001',
      city: 'Kraków',
    };
    const orderId = randomUUID();
    expect(
      await inTenant(tenant, (ctx) => saveOrderBilling(ctx, orderId, person, UNREGISTERED)),
    ).toEqual({ status: 'saved' });
  });
});

describe('tenant isolation', () => {
  it('never shows one platform’s invoicing data to another', async () => {
    const tenant = randomUUID();
    await connectInvoicing(transactions(tenant), deps, FAKE_CONNECTIONS.fakturownia);
    expect(
      (await inTenant(randomUUID(), (ctx) => getInvoicingSettings(ctx))).connection,
    ).toBeNull();

    await expectTenantIsolation({
      orm: db.orm,
      entity: InvoicingConnection,
      makeData: () => ({ provider: 'infakt', credentials: 'sealed', verifiedAt: new Date() }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: InvoicingSettings,
      makeData: () => ({ defaultRate: '23' }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: InvoicingVatRate,
      makeData: () => ({ code: `r${Math.floor(Math.random() * 1000)}`, percentBasisPoints: 700 }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: InvoicingBuyer,
      makeData: () => ({ orderId: randomUUID(), kind: 'person', wantsInvoice: false }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: InvoicingDocument,
      makeData: () => ({
        orderId: randomUUID(),
        sequence: 0,
        kind: 'invoice',
        provider: 'wfirma',
        status: 'pending',
        amount: 100,
        currency: 'PLN',
        content: {},
      }),
    });
  });
});
