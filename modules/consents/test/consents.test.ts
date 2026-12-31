import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import type { EventBus, TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  Consent,
  LegalLinks,
  confirmHeldConsents,
  deleteStudentConsents,
  exportConsents,
  getLegalLinks,
  holdConsents,
  legalAddressProblem,
  legalLinksOn,
  marketingConsents,
  marketingUserIds,
  orderConsents,
  recordConsents,
  saveLegalLinks,
  withdrawMarketing,
  type GivenConsents,
} from '../src/index';

// ADR 0042: the creator's legal links and what people agreed to.

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase({ entities: [LegalLinks, Consent] });
});
afterAll(async () => {
  await db?.drop();
});

/** Whose marketing consent changed, as announced. */
let changed: unknown[] = [];
const events: EventBus = {
  emit: (_context, event, payload) => {
    expect(event.name).toBe('consents.marketing-changed');
    changed.push(payload);
    return Promise.resolve();
  },
  close: () => Promise.resolve(),
};
beforeEach(() => {
  changed = [];
});

const NOW = new Date('2026-12-30T12:00:00Z');
const hours = (count: number) => new Date(NOW.getTime() + count * 3_600_000);
const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const TERMS = {
  kind: 'terms' as const,
  text: 'Akceptuję regulamin',
  links: [{ document: 'terms' as const, url: 'https://anna.test/regulamin' }],
};
const MARKETING = { kind: 'marketing' as const, text: 'Chcę dostawać nowości' };
const given = (consents: GivenConsents['consents'], more = {}): GivenConsents => ({
  locale: 'pl',
  source: 'checkout',
  consents,
  ...more,
});

describe('legal links', () => {
  it('takes https addresses and pages of the platform only', () => {
    for (const address of ['', ' https://anna.pl/regulamin.pdf ', '/regulamin', '/o-nas/dane']) {
      expect(legalAddressProblem(address), address).toBeNull();
    }
    for (const address of [
      'http://anna.pl',
      'javascript:alert(1)',
      'data:text/html,x',
      '//evil.test/x',
      '/\\evil.test',
      'regulamin',
      'https://anna:x@anna.pl',
      'https://localhost',
      'https://anna.pl/a b',
      'java\nscript:alert(1)',
    ]) {
      expect(legalAddressProblem(address), address).toBe('address');
    }
    expect(legalAddressProblem(`https://anna.pl/${'a'.repeat(500)}`)).toBe('tooLong');
  });

  it('saves, replaces and removes them per platform', async () => {
    const [tenant, other] = [randomUUID(), randomUUID()];
    expect(await inTenant(tenant, getLegalLinks)).toEqual({ terms: null, privacy: null });
    await inTenant(tenant, (ctx) =>
      saveLegalLinks(ctx, { terms: '/regulamin', privacy: ' https://anna.pl/dane ' }),
    );
    const links = await inTenant(tenant, getLegalLinks);
    expect(legalLinksOn('https://anna.test', links)).toEqual([
      { document: 'terms', url: 'https://anna.test/regulamin' },
      { document: 'privacy', url: 'https://anna.pl/dane' },
    ]);
    await inTenant(tenant, (ctx) => saveLegalLinks(ctx, { terms: '', privacy: '/dane' }));
    expect(await inTenant(tenant, getLegalLinks)).toEqual({ terms: null, privacy: '/dane' });
    await expect(
      inTenant(tenant, (ctx) => saveLegalLinks(ctx, { terms: 'http://a.pl', privacy: '' })),
    ).rejects.toThrow();
    expect(await inTenant(other, getLegalLinks)).toEqual({ terms: null, privacy: null });
  });
});

describe('consents', () => {
  it('keeps the text, the links and the time with the order', async () => {
    const [tenant, userId, orderId] = [randomUUID(), randomUUID(), randomUUID()];
    await inTenant(tenant, (ctx) =>
      recordConsents(ctx, events, { userId, ...given([TERMS, MARKETING], { orderId }) }, NOW),
    );
    const kept = await inTenant(tenant, (ctx) => orderConsents(ctx, orderId));
    expect(kept).toHaveLength(2);
    expect(kept).toContainEqual({
      ...TERMS,
      locale: 'pl',
      source: 'checkout',
      orderId,
      givenAt: NOW,
      confirmedAt: null,
      withdrawnAt: null,
    });
  });

  it('withdraws the marketing consent and gives it again, keeping the history', async () => {
    const [tenant, userId] = [randomUUID(), randomUUID()];
    const give = (at: Date) =>
      inTenant(tenant, (ctx) => recordConsents(ctx, events, { userId, ...given([MARKETING]) }, at));
    const active = () => inTenant(tenant, marketingUserIds);
    await Promise.all([give(NOW), give(hours(1))]);
    expect(await active()).toEqual([userId]);
    expect(await inTenant(tenant, (ctx) => exportConsents(ctx, { userId }))).toHaveLength(1);

    await inTenant(tenant, (ctx) => withdrawMarketing(ctx, events, userId, hours(2)));
    expect(await active()).toEqual([]);
    await give(hours(3));
    const history = await inTenant(tenant, (ctx) => exportConsents(ctx, { userId }));
    expect(history.map((each) => each.withdrawnAt)).toEqual([hours(2), null]);
    // Announced once for each change: given, withdrawn, given again.
    expect(changed).toEqual([{ userId }, { userId }, { userId }]);
    await inTenant(tenant, (ctx) => withdrawMarketing(ctx, events, randomUUID()));
    await inTenant(tenant, (ctx) => recordConsents(ctx, events, { userId, ...given([TERMS]) }));
    expect(changed).toHaveLength(3);
    const lasting = await inTenant(tenant, (ctx) => marketingConsents(ctx, [userId, randomUUID()]));
    expect([...lasting].map(([id, consent]) => [id, consent.givenAt])).toEqual([
      [userId, hours(3)],
    ]);
  });

  it('counts a held consent only once its link is confirmed', async () => {
    const [tenant, userId] = [randomUUID(), randomUUID()];
    const claim = given([TERMS, MARKETING], { source: 'free-claim' });
    await inTenant(tenant, async (ctx) => {
      await holdConsents(ctx, { token: 'stary', ...claim }, hours(-72));
      await holdConsents(ctx, { token: 'link', ...claim }, NOW);
      expect(await marketingUserIds(ctx)).toEqual([]);
      expect(await exportConsents(ctx)).toEqual([]);
      // Links nobody confirmed are gone.
      expect(await ctx.em.count(Consent, {})).toBe(2);
      await confirmHeldConsents(ctx, events, { token: 'inny', userId }, hours(1));
      expect(await marketingUserIds(ctx)).toEqual([]);
      expect(changed).toEqual([]);
    });
    await inTenant(tenant, (ctx) =>
      confirmHeldConsents(ctx, events, { token: 'link', userId }, hours(1)),
    );
    expect(changed).toEqual([{ userId }]);
    expect(await inTenant(tenant, marketingUserIds)).toEqual([userId]);
    const kept = await inTenant(tenant, (ctx) => exportConsents(ctx));
    expect(kept.map(({ givenAt, confirmedAt }) => [givenAt, confirmedAt])).toEqual([
      [NOW, hours(1)],
      [NOW, hours(1)],
    ]);
  });

  it('never brings a withdrawn consent back with an older link, and frees one from its order', async () => {
    const [tenant, userId, orderId] = [randomUUID(), randomUUID(), randomUUID()];
    const claim = given([MARKETING], { source: 'free-claim' });
    const active = () => inTenant(tenant, (ctx) => marketingConsents(ctx, [userId]));
    await inTenant(tenant, async (ctx) => {
      await recordConsents(ctx, events, { userId, ...given([MARKETING], { orderId }) }, hours(-1));
      for (const token of ['pierwszy', 'drugi']) await holdConsents(ctx, { token, ...claim }, NOW);
    });
    const confirm = (token: string, at: Date) =>
      inTenant(tenant, (ctx) => confirmHeldConsents(ctx, events, { token, userId }, at));
    await confirm('pierwszy', hours(1));
    // The confirmed one no longer depends on whether the order gets paid.
    expect((await active()).get(userId)).toMatchObject({ orderId: null, confirmedAt: hours(1) });
    await inTenant(tenant, (ctx) => withdrawMarketing(ctx, events, userId, hours(2)));
    await confirm('drugi', hours(3));
    expect((await active()).size).toBe(0);
  });

  it('deletes a person’s consents but those of an order', async () => {
    const [tenant, userId, other, orderId] = Array.from({ length: 4 }, () => randomUUID()) as [
      string,
      string,
      string,
      string,
    ];
    await inTenant(tenant, async (ctx) => {
      await recordConsents(ctx, events, { userId, ...given([TERMS, MARKETING], { orderId }) }, NOW);
      await recordConsents(
        ctx,
        events,
        { userId, ...given([TERMS], { source: 'free-claim' }) },
        NOW,
      );
      await recordConsents(ctx, events, { userId: other, ...given([MARKETING]) }, NOW);
      await deleteStudentConsents(ctx, userId);
    });
    const left = await inTenant(tenant, (ctx) => exportConsents(ctx));
    expect(left.map((each) => [each.userId, each.kind, each.orderId]).sort()).toEqual(
      [
        [userId, 'terms', orderId],
        [other, 'marketing', null],
      ].sort(),
    );
  });

  it('isolates tenants', async () => {
    await expectTenantIsolation({
      orm: db.orm,
      entity: LegalLinks,
      owner: randomUUID(),
      makeData: () => ({ terms: '/regulamin', privacy: null }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: Consent,
      owner: randomUUID(),
      makeData: () => ({
        userId: randomUUID(),
        ...MARKETING,
        links: [],
        locale: 'pl',
        source: 'account',
        givenAt: NOW,
      }),
    });
  });
});
