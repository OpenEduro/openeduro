import { randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OrganizationProfile,
  getProfile,
  isSetUp,
  saveAbout,
  saveLocaleSettings,
  type AboutInput,
} from '../src/index';

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase({ entities: [OrganizationProfile] });
});

afterAll(async () => {
  await db?.drop();
});

const inTenant = <T>(
  tenantId: string,
  work: (ctx: { em: never; tenantId: string }) => Promise<T>,
) => withTenant(db.orm, tenantId, (em) => work({ em: em as never, tenantId }));

const ABOUT: AboutInput = {
  role: 'coach',
  offers: ['courses', 'consultations'],
  origin: 'new',
};
const LOCALE = { locale: 'pl', currency: 'PLN', timeZone: 'Europe/Warsaw' } as const;

describe('organization profile (Onboarding mockups, ADR 0014)', () => {
  it('starts empty and is not set up until language, currency and time zone are saved', async () => {
    const tenant = randomUUID();

    const empty = await inTenant(tenant, (ctx) => getProfile(ctx));
    await inTenant(tenant, (ctx) => saveAbout(ctx, ABOUT));
    const afterAbout = await inTenant(tenant, (ctx) => getProfile(ctx));
    await inTenant(tenant, (ctx) => saveLocaleSettings(ctx, LOCALE));
    const afterLocale = await inTenant(tenant, (ctx) => getProfile(ctx));

    expect(isSetUp(empty)).toBe(false);
    expect(isSetUp(afterAbout)).toBe(false);
    expect(afterLocale).toEqual({
      role: 'coach',
      roleOther: null,
      offers: ['courses', 'consultations'],
      origin: 'new',
      locale: 'pl',
      currency: 'PLN',
      timeZone: 'Europe/Warsaw',
      brandColor: null,
      logoFileId: null,
      cataloguePhotoFileId: null,
      catalogueHeadline: null,
      catalogueTagline: null,
      setupListHidden: false,
      deletionDueAt: null,
    });
    expect(isSetUp(afterLocale)).toBe(true);
  });

  it('keeps the other answers when one step is saved again', async () => {
    const tenant = randomUUID();
    await inTenant(tenant, (ctx) => saveLocaleSettings(ctx, LOCALE));

    await inTenant(tenant, (ctx) =>
      saveAbout(ctx, {
        role: 'other',
        roleOther: '  Fizjoterapeutka  ',
        offers: ['community'],
        origin: 'moving',
      }),
    );
    const profile = await inTenant(tenant, (ctx) => getProfile(ctx));

    expect(profile).toMatchObject({ role: 'other', roleOther: 'Fizjoterapeutka', locale: 'pl' });
  });

  it.each([
    [{ ...ABOUT, offers: [] }, 'offers'],
    [{ ...ABOUT, role: 'other' }, 'roleOther'],
    [{ ...ABOUT, role: 'other', roleOther: 'x'.repeat(61) }, 'roleOther'],
    [{ ...ABOUT, role: 'astronaut' }, 'role'],
  ])('refuses the answers %j', async (input, field) => {
    const tenant = randomUUID();

    await expect(inTenant(tenant, (ctx) => saveAbout(ctx, input as never))).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: [field] })],
    });
  });

  it.each([
    [{ ...LOCALE, locale: 'de' }, 'locale'],
    [{ ...LOCALE, currency: 'USD' }, 'currency'],
    [{ ...LOCALE, timeZone: 'Mars/Olympus' }, 'timeZone'],
  ])('refuses the settings %j', async (input, field) => {
    const tenant = randomUUID();

    await expect(
      inTenant(tenant, (ctx) => saveLocaleSettings(ctx, input as never)),
    ).rejects.toMatchObject({ issues: [expect.objectContaining({ path: [field] })] });
  });

  it('never shows one tenant the profile of another (CLAUDE.md invariant 3)', async () => {
    await expect(
      expectTenantIsolation({ orm: db.orm, entity: OrganizationProfile, makeData: () => ({}) }),
    ).resolves.toBeUndefined();
  });
});
