import { randomBytes, randomUUID } from 'node:crypto';
import { withTenant } from '@openeduro/db';
import { createSecretBox, type EventBus, type TenantContext } from '@openeduro/platform';
import { createTestDatabase, expectTenantIsolation, type TestDatabase } from '@openeduro/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  COUPON_FIELDS,
  MailingConnection,
  MailingContact,
  ProviderError,
  addTag,
  checkMailing,
  connectMailing,
  contactChanged,
  deleteStudentMailing,
  disconnectMailing,
  exportStudentMailing,
  getMailingSettings,
  handleMailingWebhook,
  hasTag,
  mailingConnected,
  queueEveryone,
  removeTag,
  sendChanges,
  setContactFields,
  type MailingApi,
  type MailingDeps,
  type MailingServices,
} from '../src/index';
import { FAKE_KEYS, createFakeMailing, type FakeMailing } from '../src/testing';

// ADR 0049: the platform's people at its mailing service; the database is real, the service a fake, the queue a list.

let db: TestDatabase;
let fake: FakeMailing;
let deps: MailingDeps;
let services: MailingServices;
let queued: { tenant: string; name: string; payload: unknown; startAfter?: Date | undefined }[];
let people: Map<string, { email: string; name: string; agreedAt: Date | null }>;
const box = createSecretBox(randomBytes(32));
const URL = 'https://app.example.com/api/webhooks/mailing/x';
const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

beforeAll(async () => {
  db = await createTestDatabase({ entities: [MailingConnection, MailingContact] });
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(() => {
  fake = createFakeMailing();
  deps = { box, clients: fake.clients };
  queued = [];
  people = new Map();
  const events: EventBus = {
    emit: (context, event, payload, options) => {
      queued.push({
        tenant: context.tenantId,
        name: event.name,
        payload,
        startAfter: options?.startAfter,
      });
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
  services = {
    events,
    person: (_context, userId) => Promise.resolve(people.get(userId) ?? null),
    agreedUserIds: () =>
      Promise.resolve([...people].flatMap(([id, { agreedAt }]) => (agreedAt ? [id] : []))),
    withdrawConsent: (_context, userId) => {
      const person = people.get(userId);
      if (person) person.agreedAt = null;
      return Promise.resolve();
    },
  };
});

const inTenant = <T>(tenantId: string, work: (ctx: TenantContext) => Promise<T>) =>
  withTenant(db.orm, tenantId, (em) => work({ em, tenantId }));
const transactions =
  (tenantId: string) =>
  <T>(work: (ctx: TenantContext) => Promise<T>) =>
    inTenant(tenantId, work);

type Provider = 'mailerlite' | 'activecampaign';
const input = (provider: Provider) => ({ listId: '', account: '', ...FAKE_KEYS[provider] });
const connect = (tenant: string, provider: Provider = 'mailerlite', over = {}) =>
  connectMailing(transactions(tenant), deps, services.events, {
    ...input(provider),
    ...over,
    webhookUrl: URL,
  });
/** Runs the jobs queued so far that may start, and those they queue, as the worker would. */
async function work(tenant: string, now = new Date()): Promise<void> {
  for (let left = 200; left > 0; left -= 1) {
    const index = queued.findIndex(
      (job) =>
        job.tenant === tenant && (job.startAfter ?? now) <= now && job.name !== 'mailing.tags-read',
    );
    const [job] = index < 0 ? [] : queued.splice(index, 1);
    if (!job) return;
    const { connectionId } = job.payload as { connectionId: string };
    await inTenant(tenant, (ctx) =>
      job.name === mailingConnected.name
        ? queueEveryone(ctx, services, connectionId)
        : sendChanges(ctx, deps, services, connectionId, () => now),
    );
  }
  throw new Error('The jobs never end');
}
function student(name = 'Ola Nowak', agreedAt: Date | null = ago(60)) {
  const userId = randomUUID();
  const email = `${userId}@test.pl`;
  people.set(userId, { email, name, agreedAt });
  return { userId, email };
}
const set = (userId: string, agreedAt: Date | null) => {
  const person = people.get(userId);
  if (person) person.agreedAt = agreedAt;
};
const changed = async (tenant: string, userId: string) => {
  await inTenant(tenant, (ctx) => contactChanged(ctx, services.events, userId));
  await work(tenant);
};
const settings = (tenant: string) => inTenant(tenant, getMailingSettings);

describe('the connection', () => {
  it('is checked before it is saved, and its key is sealed and never shown', async () => {
    const tenant = randomUUID();
    expect(await settings(tenant)).toEqual({ connection: null, active: 0, waiting: 0, refused: 0 });
    await expect(connect(tenant, 'mailerlite', { apiKey: 'zly' })).rejects.toMatchObject({
      code: 'invalid-credentials',
    });
    await expect(connect(tenant, 'mailerlite', { apiKey: '' })).rejects.toMatchObject({
      code: 'key-required',
    });
    expect(await checkMailing(transactions(tenant), deps, input('mailerlite'))).toEqual({
      subscribers: 0,
      lists: [],
    });
    expect((await settings(tenant)).connection).toBeNull();
    await connect(tenant);
    const { connection } = await settings(tenant);
    expect(connection).toMatchObject({ provider: 'mailerlite', broken: false, webhook: true });
    expect(JSON.stringify(connection)).not.toContain(FAKE_KEYS.mailerlite.apiKey);
    const row = await inTenant(tenant, ({ em }) => em.findOneOrFail(MailingConnection, {}));
    expect(row.credentials).not.toContain(FAKE_KEYS.mailerlite.apiKey);
    // An empty key keeps the saved one; the webhook before is taken back.
    await connect(tenant, 'mailerlite', { apiKey: '' });
    expect(fake.webhooks()).toHaveLength(1);
  });

  it('asks for one of ActiveCampaign’s lists, and never sends a saved key to another account', async () => {
    const tenant = randomUUID();
    const { lists } = await checkMailing(transactions(tenant), deps, input('activecampaign'));
    expect(lists).toHaveLength(2);
    for (const listId of ['', '9']) {
      await expect(connect(tenant, 'activecampaign', { listId })).rejects.toMatchObject({
        code: 'list-required',
      });
    }
    await connect(tenant, 'activecampaign');
    expect((await settings(tenant)).connection).toMatchObject({
      account: 'anna',
      list: { id: '1', name: 'Newsletter' },
    });
    await expect(
      connect(tenant, 'activecampaign', { account: 'inna', apiKey: '' }),
    ).rejects.toMatchObject({ code: 'key-required' });
  });

  it('is made without the webhook when the service does not take its address', async () => {
    const tenant = randomUUID();
    const open = deps.clients.mailerlite;
    deps = {
      box,
      clients: {
        ...deps.clients,
        mailerlite: (credentials) => ({
          ...open(credentials),
          createWebhook: () => {
            fake.failNext({ status: 422 });
            return open(credentials).createWebhook(URL);
          },
        }),
      },
    };
    await connect(tenant);
    expect((await settings(tenant)).connection).toMatchObject({ webhook: false });
  });

  it('is removed with the webhook, even when the service no longer takes the key', async () => {
    const [tenant, ola] = [randomUUID(), student()];
    await connect(tenant);
    await work(tenant);
    expect(await inTenant(tenant, (ctx) => ctx.em.count(MailingContact, {}))).toBe(1);
    await disconnectMailing(transactions(tenant), deps);
    expect(fake.webhooks()).toEqual([]);
    expect((await settings(tenant)).connection).toBeNull();
    expect(await settings(tenant)).toMatchObject({ active: 0 });
    // What is there stays the creator's.
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
    await connect(tenant);
    fake.failNext({ status: 401 });
    await disconnectMailing(transactions(tenant), deps);
    expect((await settings(tenant)).connection).toBeNull();
    await disconnectMailing(transactions(tenant), deps);
  });
});

describe.each(['mailerlite', 'activecampaign'] as const)('people at %s', (provider) => {
  it('sends everyone who agreed once it is connected, with their name only', async () => {
    const tenant = randomUUID();
    const [ola, jan, ewa] = [student('Ola Maria Nowak'), student('Jan'), student('Ewa', null)];
    await connect(tenant, provider);
    expect(await settings(tenant)).toMatchObject({ active: 0 });
    await work(tenant);
    expect(fake.person(ola.email)).toEqual({
      email: ola.email,
      firstName: 'Ola',
      lastName: 'Maria Nowak',
      state: 'active',
      tags: [],
    });
    expect(fake.person(jan.email)).toMatchObject({ firstName: 'Jan', lastName: '' });
    expect(fake.person(ewa.email)).toBeNull();
    expect(await settings(tenant)).toMatchObject({ active: 2, waiting: 0, refused: 0 });
  });

  it('follows the consent: given, withdrawn, given again', async () => {
    const tenant = randomUUID();
    await connect(tenant, provider);
    const ola = student('Ola', null);
    await changed(tenant, ola.userId);
    expect(fake.people()).toEqual([]);
    set(ola.userId, ago(3));
    await changed(tenant, ola.userId);
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
    set(ola.userId, null);
    await changed(tenant, ola.userId);
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
    // Even one ticked before the service heard of the withdrawal.
    set(ola.userId, ago(1));
    await changed(tenant, ola.userId);
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
  });

  it('takes an unsubscription from the service, and brings nobody back but by a new consent', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    await work(tenant);
    fake.change(ola.email, 'unsubscribed');
    const call = fake.webhookCall(ola.email, 'unsubscribe');
    const handle = (body: string, headers: Headers) =>
      inTenant(tenant, (ctx) => handleMailingWebhook(ctx, deps, services.events, body, headers));
    expect(await handle(call.body, new Headers())).toBe('refused');
    expect(await handle(`${call.body}x`, call.headers)).toBe('refused');
    expect(await handle(call.body, call.headers)).toBe('received');
    await work(tenant);
    expect(people.get(ola.userId)?.agreedAt).toBeNull();
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
    // The same call again, after they agreed anew, changes nothing.
    set(ola.userId, new Date());
    await changed(tenant, ola.userId);
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
    expect(await handle(call.body, call.headers)).toBe('received');
    await work(tenant);
    expect(people.get(ola.userId)?.agreedAt).not.toBeNull();
  });

  it('notices an unsubscription it was not told of before it tags', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    await work(tenant);
    fake.change(ola.email, 'unsubscribed');
    await inTenant(tenant, (ctx) =>
      addTag(ctx, services.events, { userId: ola.userId, tag: 'start' }),
    );
    await work(tenant);
    expect(people.get(ola.userId)?.agreedAt).toBeNull();
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed', tags: [] });
  });

  it('respects people who unsubscribed before OpenEduro came, unless they agreed since', async () => {
    const tenant = randomUUID();
    const [before, after] = [student('Ola', ago(60)), student('Jan', ago(-60))];
    // There already, by another way than this platform.
    const elsewhere = randomUUID();
    await connect(elsewhere, provider);
    await work(elsewhere);
    fake.change(before.email, 'unsubscribed');
    fake.change(after.email, 'unsubscribed');
    await connect(tenant, provider);
    await work(tenant);
    expect(people.get(before.userId)?.agreedAt).toBeNull();
    expect(fake.person(before.email)).toMatchObject({ state: 'unsubscribed' });
    expect(fake.person(after.email)).toMatchObject({ state: 'active' });
  });

  it('keeps the consent of a bounced address and stops tagging it', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    await work(tenant);
    fake.change(ola.email, 'bounced');
    const call = fake.webhookCall(ola.email, 'bounce');
    await inTenant(tenant, (ctx) =>
      handleMailingWebhook(ctx, deps, services.events, call.body, call.headers),
    );
    await inTenant(tenant, (ctx) =>
      addTag(ctx, services.events, { userId: ola.userId, tag: 'start' }),
    );
    await work(tenant);
    expect(people.get(ola.userId)?.agreedAt).not.toBeNull();
    expect(fake.person(ola.email)).toMatchObject({ state: 'bounced', tags: [] });
    expect(await settings(tenant)).toMatchObject({ active: 0, waiting: 0 });
  });

  it('writes fields before it changes tags, and takes tags off (ADR 0053)', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    const tell = (code: string) =>
      inTenant(tenant, async (ctx) => {
        const { userId } = ola;
        await addTag(ctx, services.events, { userId, tag: 'kupon' });
        await setContactFields(ctx, services.events, {
          userId,
          fields: [
            { name: COUPON_FIELDS.code, value: code },
            { name: COUPON_FIELDS.validUntil, value: '3.01.2027, 12:00' },
          ],
        });
      });
    // The last code before it is sent is the one that counts.
    await tell('OLD');
    await tell('NEW');
    await work(tenant);
    expect(fake.fields(ola.email)).toEqual({
      [COUPON_FIELDS.code]: 'NEW',
      [COUPON_FIELDS.validUntil]: '3.01.2027, 12:00',
    });
    expect(fake.person(ola.email)?.tags).toEqual(['kupon']);
    const sent = fake.requests.map((request) => request.split('?')[0] ?? '');
    const last = (pattern: RegExp) => sent.findLastIndex((request) => pattern.test(request));
    expect(last(provider === 'mailerlite' ? /^PUT/ : /^POST.*fieldValues$/)).toBeLessThan(
      last(provider === 'mailerlite' ? /^POST.*\/groups\// : /^POST.*contactTags$/),
    );

    const { userId } = ola;
    await inTenant(tenant, async (ctx) => {
      await addTag(ctx, services.events, { userId, tag: 'nowy' });
      await removeTag(ctx, services.events, { userId, tag: 'nowy' });
      await removeTag(ctx, services.events, { userId, tag: 'kupon' });
      // The last word counts.
      await removeTag(ctx, services.events, { userId, tag: 'stary' });
      await addTag(ctx, services.events, { userId, tag: 'stary' });
    });
    await work(tenant);
    expect(fake.person(ola.email)?.tags).toEqual(['stary']);
    // Everything was told: nothing is sent again.
    const before = fake.requests.length;
    await changed(tenant, userId);
    expect(fake.requests.slice(before).every((request) => request.startsWith('GET'))).toBe(true);
  });

  it('changes the tags also when the service refuses a field (ADR 0053)', async () => {
    const tenant = randomUUID();
    const { userId, email } = student();
    await connect(tenant, provider);
    const refuse = (api: MailingApi): MailingApi => ({
      ...api,
      setField: () => Promise.reject(new ProviderError('rejected', 'HTTP 422')),
    });
    const { clients } = fake;
    deps = {
      ...deps,
      clients: {
        mailerlite: (credentials) => refuse(clients.mailerlite(credentials)),
        activecampaign: (credentials) => refuse(clients.activecampaign(credentials)),
      },
    };
    await inTenant(tenant, async (ctx) => {
      const fields = [{ name: COUPON_FIELDS.code, value: 'ABC' }];
      await setContactFields(ctx, services.events, { userId, fields });
      await addTag(ctx, services.events, { userId, tag: 'kupon' });
    });
    await work(tenant);
    expect(fake.person(email)?.tags).toEqual(['kupon']);
    expect(await settings(tenant)).toMatchObject({ waiting: 0, refused: 1 });
  });

  it('tells no code of someone who did not agree, and forgets it (ADR 0053)', async () => {
    const tenant = randomUUID();
    const ewa = student('Ewa', null);
    await connect(tenant, provider);
    await inTenant(tenant, (ctx) =>
      setContactFields(ctx, services.events, {
        userId: ewa.userId,
        fields: [{ name: COUPON_FIELDS.code, value: 'ABC' }],
      }),
    );
    await work(tenant);
    expect(fake.person(ewa.email)).toBeNull();
    set(ewa.userId, new Date());
    await changed(tenant, ewa.userId);
    expect(fake.fields(ewa.email)).toEqual({});
  });

  it('adds tags and tells whether the person has one', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    const tag = (name: string) =>
      inTenant(tenant, (ctx) => addTag(ctx, services.events, { userId: ola.userId, tag: name }));
    // Asked for before the person is there: they are sent first.
    await tag('start');
    await tag('plus');
    await tag('start');
    await work(tenant);
    expect(fake.person(ola.email)?.tags).toEqual(['start', 'plus']);

    const since = new Date();
    const ask = (name: string, from = since) =>
      inTenant(tenant, (ctx) =>
        hasTag(ctx, services.events, { userId: ola.userId, tag: name, since: from }),
      );
    expect(await ask('klik')).toBeNull();
    expect(await ask('start')).toBeNull();
    await work(tenant);
    expect(queued.filter(({ name }) => name === 'mailing.tags-read')).toEqual([
      expect.objectContaining({ payload: { userId: ola.userId } }),
    ]);
    expect([await ask('klik'), await ask('start')]).toEqual([false, true]);
    // An older answer does not count for a newer question.
    fake.tag(ola.email, 'klik');
    const later = new Date(Date.now() + 1_000);
    expect(await ask('klik', later)).toBeNull();
    await work(tenant);
    expect(await ask('klik', later)).toBe(true);
    // Nobody the service was never told about has a tag.
    const ewa = student('Ewa', null);
    const askEwa = () =>
      inTenant(tenant, (ctx) =>
        hasTag(ctx, services.events, { userId: ewa.userId, tag: 'start', since }),
      );
    expect(await askEwa()).toBeNull();
    await work(tenant);
    expect(await askEwa()).toBe(false);
  });

  it('unsubscribes someone whose subscription was made but not recorded', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    await inTenant(tenant, (ctx) =>
      addTag(ctx, services.events, { userId: ola.userId, tag: 'start' }),
    );
    // On the list, then the service fails on the tag, before OpenEduro knows how it ended.
    const open = deps.clients;
    const failing =
      <C>(make: (credentials: C) => MailingApi) =>
      (credentials: C) => ({
        ...make(credentials),
        addTag: () => Promise.reject(new ProviderError('unreachable')),
      });
    deps.clients = {
      mailerlite: failing(open.mailerlite),
      activecampaign: failing(open.activecampaign),
    };
    await work(tenant);
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
    deps.clients = open;
    set(ola.userId, null);
    await inTenant(tenant, (ctx) => contactChanged(ctx, services.events, ola.userId));
    await work(tenant, new Date(Date.now() + 10 * MINUTE));
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
  });

  it('catches up with what happened while it was disconnected', async () => {
    const tenant = randomUUID();
    const [ola, jan, ewa] = [student(), student('Jan'), student('Ewa')];
    await connect(tenant, provider);
    await work(tenant);
    await disconnectMailing(transactions(tenant), deps);
    set(ola.userId, null);
    await changed(tenant, ola.userId);
    await inTenant(tenant, (ctx) => deleteStudentMailing(ctx, services.events, jan));
    people.delete(jan.userId);
    // Nothing that names the deleted person is kept meanwhile.
    const kept = await inTenant(tenant, ({ em }) => em.find(MailingContact, { userId: null }));
    expect(kept.map(({ email }) => email)).toEqual([null]);
    expect(fake.person(ola.email)).toMatchObject({ state: 'active' });
    await connect(tenant, provider);
    await work(tenant);
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
    expect(fake.person(jan.email)).toBeNull();
    expect(fake.person(ewa.email)).toMatchObject({ state: 'active' });
  });

  it('keeps a consent given while the service answered about the one before', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant, provider);
    await work(tenant);
    fake.change(ola.email, 'unsubscribed');
    const anew = new Date();
    const { person } = services;
    let asked = 0;
    services.person = async (context, userId) => {
      asked += 1;
      if (asked === 2) set(ola.userId, anew);
      return person(context, userId).then((found) => found && { ...found });
    };
    await changed(tenant, ola.userId);
    expect(people.get(ola.userId)?.agreedAt).toEqual(anew);
  });

  it('deletes at the service whoever deleted their account', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [student(), student('Jan')];
    await connect(tenant, provider);
    await work(tenant);
    const remove = (who: { userId: string; email: string }) =>
      inTenant(tenant, (ctx) => deleteStudentMailing(ctx, services.events, who));
    await remove(ola);
    people.delete(ola.userId);
    // The service is down at first.
    fake.failNext('network');
    await work(tenant);
    expect(fake.person(ola.email)).not.toBeNull();
    await work(tenant, new Date(Date.now() + 10 * MINUTE));
    expect(fake.person(ola.email)).toBeNull();
    // Deleted while the answer that names them at the service was lost: found by the address.
    const ewa = student('Ewa');
    await inTenant(tenant, (ctx) => contactChanged(ctx, services.events, ewa.userId));
    fake.failNext({ status: 503 });
    await work(tenant);
    await remove(ewa);
    people.delete(ewa.userId);
    await work(tenant, new Date(Date.now() + 10 * MINUTE));
    expect(fake.person(jan.email)).toMatchObject({ state: 'active' });
    expect(await inTenant(tenant, (ctx) => ctx.em.count(MailingContact, {}))).toBe(1);
    // A report about them that comes late leaves nothing behind.
    await changed(tenant, ewa.userId);
    expect(await inTenant(tenant, (ctx) => ctx.em.count(MailingContact, {}))).toBe(1);
    // One the service was never told about needs nothing.
    await remove({ userId: randomUUID(), email: 'nikt@test.pl' });
  });
});

describe('trouble', () => {
  it('tries again later when the service does not answer', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [student(), student('Jan')];
    await connect(tenant);
    fake.failNext('network');
    await work(tenant);
    // The rest waits too: the service is down, not the person wrong.
    expect(fake.people()).toEqual([]);
    expect(await settings(tenant)).toMatchObject({ waiting: 2 });
    await work(tenant, new Date(Date.now() + 5 * MINUTE));
    expect(fake.person(ola.email)).not.toBeNull();
    expect(fake.person(jan.email)).not.toBeNull();
  });

  it('never lets one person the service fails on hold up the others for long', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [student(), student('Jan', null)];
    await connect(tenant);
    let now = Date.now();
    // Ola fails again and again: the waits for them grow to hours.
    for (let round = 0; round < 9; round += 1) {
      fake.failNext({ status: 500 });
      await work(tenant, new Date(now));
      now += 5 * 60 * MINUTE;
    }
    expect(fake.person(ola.email)).toBeNull();
    fake.failNext({ status: 500 });
    await work(tenant, new Date(now));
    set(jan.userId, ago(1));
    await inTenant(tenant, (ctx) => contactChanged(ctx, services.events, jan.userId));
    await work(tenant, new Date(now + 6 * MINUTE));
    expect(fake.person(jan.email)).not.toBeNull();
    expect(fake.person(ola.email)).toBeNull();
    await work(tenant, new Date(now + 7 * 60 * MINUTE));
    expect(fake.person(ola.email)).not.toBeNull();
  });

  it('waits as long as the service asks', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    fake.failNext({ status: 429, headers: { 'retry-after': '120' } });
    const now = Date.now();
    await work(tenant, new Date(now));
    await work(tenant, new Date(now + 110_000));
    expect(fake.person(ola.email)).toBeNull();
    await work(tenant, new Date(now + 5 * MINUTE));
    expect(fake.person(ola.email)).not.toBeNull();
  });

  it('repeats what was done but not answered without harm', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    const before = fake.requests.length;
    await inTenant(tenant, (ctx) =>
      addTag(ctx, services.events, { userId: ola.userId, tag: 'start' }),
    );
    // find, subscribe (lost)
    const open = deps.clients.mailerlite;
    let lost = false;
    deps.clients = {
      ...deps.clients,
      mailerlite: (credentials) => {
        const api = open(credentials);
        return {
          ...api,
          subscribe: (person, options) => {
            if (!lost) fake.failNext('lost');
            lost = true;
            return api.subscribe(person, options);
          },
        };
      },
    };
    await work(tenant);
    expect(fake.requests.length).toBeGreaterThan(before);
    await work(tenant, new Date(Date.now() + 5 * MINUTE));
    expect(fake.people()).toHaveLength(1);
    expect(fake.person(ola.email)?.tags).toEqual(['start']);
  });

  it('gives up on a person the service refuses and goes on with the others', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [student(), student('Jan')];
    await connect(tenant);
    fake.failNext({ status: 422 });
    await work(tenant);
    expect([ola, jan].filter(({ email }) => fake.person(email))).toHaveLength(1);
    expect(await settings(tenant)).toMatchObject({ active: 1, waiting: 0, refused: 1 });
    // Their next change is a new try.
    await changed(tenant, ola.userId);
    await changed(tenant, jan.userId);
    expect(await settings(tenant)).toMatchObject({ active: 2, refused: 0 });
  });

  it('never gives up on deleting someone, even when the service refuses', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    await work(tenant);
    await inTenant(tenant, (ctx) => deleteStudentMailing(ctx, services.events, ola));
    fake.failNext({ status: 422 });
    await work(tenant);
    expect(fake.person(ola.email)).not.toBeNull();
    await work(tenant, new Date(Date.now() + 10 * MINUTE));
    expect(fake.person(ola.email)).toBeNull();
  });

  it('follows people to another list, and takes them off both', async () => {
    const tenant = randomUUID();
    const [ola, jan] = [student(), student('Jan')];
    await connect(tenant, 'activecampaign');
    await work(tenant);
    // Jan leaves the first list, and nobody told OpenEduro.
    fake.change(jan.email, 'unsubscribed');
    await connect(tenant, 'activecampaign', { listId: '2' });
    await work(tenant);
    expect(fake.lists(ola.email)).toEqual({ 1: 'active', 2: 'active' });
    expect(fake.lists(jan.email)).toEqual({ 1: 'unsubscribed' });
    expect(people.get(jan.userId)?.agreedAt).toBeNull();
    set(ola.userId, null);
    await changed(tenant, ola.userId);
    expect(fake.lists(ola.email)).toEqual({ 1: 'unsubscribed', 2: 'unsubscribed' });
  });

  it('forgets the people of another account', async () => {
    const tenant = randomUUID();
    student();
    await connect(tenant, 'activecampaign');
    await work(tenant);
    await connect(tenant, 'mailerlite');
    const rows = await inTenant(tenant, ({ em }) => em.count(MailingContact, {}));
    expect(rows).toBe(0);
  });

  it('stops when the key is refused, and goes on with a new one', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    await work(tenant);
    set(ola.userId, null);
    fake.failNext({ status: 401 });
    await changed(tenant, ola.userId);
    expect(await settings(tenant)).toMatchObject({ connection: { broken: true }, waiting: 1 });
    const before = fake.requests.length;
    await changed(tenant, student('Jan').userId);
    expect(fake.requests).toHaveLength(before);
    await connect(tenant);
    await work(tenant);
    expect((await settings(tenant)).connection).toMatchObject({ broken: false });
    // The withdrawal the old key could not send.
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
  });

  it('sends a platform’s changes with one job at a time, and takes over from one that stopped', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    await inTenant(tenant, async ({ em }) => {
      await em.nativeUpdate(MailingConnection, {}, { claimedUntil: ago(-1) });
    });
    await work(tenant);
    expect(fake.person(ola.email)).toBeNull();
    const id = await inTenant(tenant, async ({ em }) => {
      return (await em.findOneOrFail(MailingConnection, {})).id;
    });
    const later = new Date(Date.now() + 2 * MINUTE);
    await inTenant(tenant, (ctx) => sendChanges(ctx, deps, services, id, () => later));
    expect(fake.person(ola.email)).not.toBeNull();
  });

  it('leaves a change made meanwhile for another round', async () => {
    const tenant = randomUUID();
    const ola = student();
    await connect(tenant);
    const open = deps.clients.mailerlite;
    let once = false;
    deps.clients = {
      ...deps.clients,
      mailerlite: (credentials) => {
        const api = open(credentials);
        return {
          ...api,
          subscribe: async (person, options) => {
            const id = await api.subscribe(person, options);
            if (!once) {
              once = true;
              set(ola.userId, null);
              await inTenant(tenant, (ctx) => contactChanged(ctx, services.events, ola.userId));
            }
            return id;
          },
        };
      },
    };
    await work(tenant);
    expect(fake.person(ola.email)).toMatchObject({ state: 'unsubscribed' });
  });

  it('does nothing without a connection', async () => {
    const [tenant, ola] = [randomUUID(), student()];
    await changed(tenant, ola.userId);
    const { userId } = ola;
    await inTenant(tenant, async (ctx) => {
      await addTag(ctx, services.events, { userId, tag: 'start' });
      expect(await hasTag(ctx, services.events, { userId, tag: 'x', since: new Date() })).toBe(
        false,
      );
      expect(await handleMailingWebhook(ctx, deps, services.events, '{}', new Headers())).toBe(
        'refused',
      );
      expect(await exportStudentMailing(ctx, userId)).toBeNull();
      expect(await ctx.em.count(MailingContact, {})).toBe(0);
    });
    expect(queued).toEqual([]);
  });

  it('keeps platforms apart', async () => {
    await expectTenantIsolation({
      orm: db.orm,
      entity: MailingContact,
      makeData: () => ({
        userId: randomUUID(),
        account: 'mailerlite',
        lists: [],
        state: 'new',
        revision: 0,
        attempts: 0,
        refused: false,
        tagsToAdd: [],
        tagsToRemove: [],
        fieldsToSet: [],
        questions: [],
      }),
    });
    await expectTenantIsolation({
      orm: db.orm,
      entity: MailingConnection,
      makeData: () => ({ provider: 'mailerlite', credentials: 'x', verifiedAt: new Date() }),
    });
  });
});
