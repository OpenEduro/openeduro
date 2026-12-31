import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mailingClientsFromEnv, openApi, webhookContacts, type MailingApi } from '../src/index';
import { ACCOUNT_SCHEMA, COUPON_FIELDS } from '../src/rules';
import { FAKE_KEYS, createFakeMailing, type FakeMailing } from '../src/testing';

// ADR 0049: both services behind one interface, against fakes that answer as their documentation describes.

const PERSON = { email: 'ola@test.pl', firstName: 'Ola', lastName: 'Nowak' };
const WEBHOOK = 'https://app.example.com/api/webhooks/mailing/x';

const cases: [string, (fake: FakeMailing) => MailingApi][] = [
  ['mailerlite', (fake) => openApi(fake.clients, FAKE_KEYS.mailerlite)],
  ['activecampaign', (fake) => openApi(fake.clients, FAKE_KEYS.activecampaign)],
];

describe.each(cases)('%s', (_name, open) => {
  it('checks the key and tells how many people there are', async () => {
    const fake = createFakeMailing();
    expect(await open(fake).check()).toMatchObject({ subscribers: 0 });
    fake.failNext({ status: 401 });
    await expect(open(fake).check()).rejects.toMatchObject({ code: 'invalid-credentials' });
    fake.failNext('network');
    await expect(open(fake).check()).rejects.toMatchObject({ code: 'unreachable' });
    fake.failNext({ status: 429, headers: { 'retry-after': '7' } });
    await expect(open(fake).check()).rejects.toMatchObject({
      code: 'unreachable',
      retryAfterSeconds: 7,
    });
    fake.failNext({ status: 200, body: { unexpected: true } });
    await expect(open(fake).check()).rejects.toMatchObject({ code: 'rejected' });
  });

  it('subscribes, finds, unsubscribes and subscribes again only when asked to', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    expect(await api.find({ email: PERSON.email })).toBeNull();
    expect(await api.find({ id: '404' })).toBeNull();
    const id = await api.subscribe(PERSON, { again: false });
    expect(await api.find({ email: PERSON.email })).toEqual({
      id,
      status: 'active',
      unsubscribedAt: null,
    });
    expect(fake.person(PERSON.email)).toMatchObject({ firstName: 'Ola', lastName: 'Nowak' });

    await api.unsubscribe(id);
    const gone = await api.find({ id });
    expect(gone).toMatchObject({ id, status: 'unsubscribed' });
    expect(Math.abs((gone?.unsubscribedAt?.getTime() ?? 0) - Date.now())).toBeLessThan(5_000);
    await api.subscribe(PERSON, { again: true });
    expect(await api.find({ id })).toMatchObject({ status: 'active' });
    fake.change(PERSON.email, 'bounced');
    expect(await api.find({ id })).toMatchObject({ status: 'bounced' });
  });

  it('tags by the exact name, making the tag once', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    const id = await api.subscribe(PERSON, { again: false });
    await api.addTag(id, 'kurs start plus');
    await api.addTag(id, 'kurs start');
    await api.addTag(id, 'kurs start');
    await open(fake).addTag(id, 'kurs start');
    expect(fake.tags()).toEqual(['kurs start plus', 'kurs start']);
    expect(await open(fake).tagsOf(id, ['kurs start', 'kurs', 'inny'])).toEqual(['kurs start']);
  });

  it('takes a tag off; one the person or the service does not have is no error', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    const id = await api.subscribe(PERSON, { again: false });
    await api.addTag(id, 'start');
    await api.addTag(id, 'plus');
    await open(fake).removeTag(id, 'start');
    await open(fake).removeTag(id, 'start');
    await api.removeTag(id, 'inny');
    await api.removeTag('404', 'plus');
    expect(fake.person(PERSON.email)?.tags).toEqual(['plus']);
    expect(fake.tags()).toEqual(['start', 'plus']);
  });

  it('writes contact fields, making each once', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    const id = await api.subscribe(PERSON, { again: false });
    await api.setField(id, COUPON_FIELDS.code, 'ABC');
    await api.setField(id, COUPON_FIELDS.validUntil, '3.01.2027, 12:00');
    await open(fake).setField(id, COUPON_FIELDS.code, 'DEF');
    expect(fake.fields(PERSON.email)).toEqual({
      [COUPON_FIELDS.code]: 'DEF',
      [COUPON_FIELDS.validUntil]: '3.01.2027, 12:00',
    });
    expect(fake.fieldNames()).toHaveLength(2);
    expect(fake.person(PERSON.email)).toMatchObject({ firstName: 'Ola', lastName: 'Nowak' });
    await expect(api.setField('404', COUPON_FIELDS.code, 'X')).rejects.toMatchObject({
      code: 'rejected',
    });
  });

  it('deletes a person; one who is gone already is no error', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    const id = await api.subscribe(PERSON, { again: false });
    await api.remove(id);
    expect(fake.person(PERSON.email)).toBeNull();
    await api.remove(id);
  });

  it('registers a webhook whose calls are signed', async () => {
    const fake = createFakeMailing();
    const api = open(fake);
    const id = await api.subscribe(PERSON, { again: false });
    const hook = await api.createWebhook(WEBHOOK);
    const call = fake.webhookCall(PERSON.email, 'unsubscribe');
    expect(call.url).toBe(WEBHOOK);
    expect(webhookContacts(api.provider, hook.secret, call.body, call.headers)).toEqual([id]);
    expect(webhookContacts(api.provider, 'inny', call.body, call.headers)).toBeNull();
    expect(webhookContacts(api.provider, hook.secret, `${call.body} `, call.headers)).toBeNull();
    expect(webhookContacts(api.provider, hook.secret, call.body, new Headers())).toBeNull();
    await api.deleteWebhook(hook.id);
    expect(fake.webhooks()).toEqual([]);
    await api.deleteWebhook(hook.id);
  });
});

describe('what differs', () => {
  it('reads several people from one MailerLite call, and nothing from a body of another shape', () => {
    const signed = (body: string) =>
      [
        body,
        new Headers({ signature: createHmac('sha256', 's').update(body).digest('hex') }),
      ] as const;
    const batch = JSON.stringify({
      events: [
        { type: 'subscriber.unsubscribed', subscriber: { id: '1' } },
        { event: 'subscriber.bounced', id: '2' },
        { event: 'subscriber.bounced', id: { $ne: 1 } },
      ],
      total: 3,
    });
    expect(webhookContacts('mailerlite', 's', ...signed(batch))).toEqual(['1', '2']);
    expect(webhookContacts('mailerlite', 's', ...signed('[]'))).toEqual([]);
    expect(webhookContacts('mailerlite', 's', ...signed('nie json'))).toEqual([]);
  });

  it('lists ActiveCampaign’s lists', async () => {
    const fake = createFakeMailing();
    const { lists } = await openApi(fake.clients, FAKE_KEYS.activecampaign).check();
    expect(lists).toEqual([
      { id: '1', name: 'Newsletter' },
      { id: '2', name: 'Klienci' },
    ]);
  });

  it('takes the account’s name or address only, never another host', () => {
    for (const given of [
      'anna',
      ' https://Anna.api-us1.com/ ',
      'anna.api-us1.com',
      'anna.activehosted.com',
    ]) {
      expect(ACCOUNT_SCHEMA.parse(given), given).toBe('anna');
    }
    for (const given of [
      '',
      'evil.test',
      'anna.api-us1.com.evil.test',
      'a/b',
      'a@b',
      '127.0.0.1',
      'https://evil.test/anna.api-us1.com',
      'anna#x',
      '-a',
    ]) {
      expect(ACCOUNT_SCHEMA.safeParse(given).success, given).toBe(false);
    }
  });

  it('may only point at a stub on this machine', () => {
    expect(() => mailingClientsFromEnv({ MAILERLITE_API_URL: 'https://evil.test' })).toThrow();
    expect(() => mailingClientsFromEnv({ ACTIVECAMPAIGN_API_URL: 'http://10.0.0.1' })).toThrow();
    mailingClientsFromEnv({ MAILERLITE_API_URL: 'http://localhost:3107' });
  });
});
