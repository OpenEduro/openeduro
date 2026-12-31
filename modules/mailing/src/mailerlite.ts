import { z } from 'zod';
import { createRequest, found, type ClientOptions } from './http';
import { ProviderError, type MailingClients, type RemoteContact } from './provider';

const BASE_URL = 'https://connect.mailerlite.com';
/** 120 requests a minute; a little is left for the settings screen. */
const SPACING_MS = 550;
const ID = z.union([z.string().min(1), z.number()]).transform(String);
const ANY = z.unknown();

const SUBSCRIBER = z.object({
  data: z.object({
    id: ID,
    status: z.string(),
    unsubscribed_at: z.string().nullish(),
    groups: z.array(z.object({ id: ID, name: z.string() })).nullish(),
  }),
});
const GROUP = z.object({ data: z.object({ id: ID, name: z.string() }) });
const GROUPS = z.object({ data: z.array(z.object({ id: ID, name: z.string() })) });
const FIELD = z.object({ key: z.string().min(1), name: z.string() });
const ONE_FIELD = z.object({ data: FIELD });
const FIELDS = z.object({ data: z.array(FIELD) });
const WEBHOOK = z.object({ data: z.object({ id: ID, secret: z.string().min(1) }) });

const WEBHOOK_EVENTS = [
  'subscriber.unsubscribed',
  'subscriber.bounced',
  'subscriber.spam_reported',
];

/** `2021-09-01 14:03:50`, read as UTC, as the webhooks spell the same field. */
function moment(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function contactOf({ data }: z.output<typeof SUBSCRIBER>): RemoteContact {
  // `junk` reported a mailing as spam: they want no more. `unconfirmed` waits for the service's own confirmation.
  const status =
    data.status === 'unsubscribed' || data.status === 'junk'
      ? 'unsubscribed'
      : data.status === 'bounced'
        ? 'bounced'
        : 'active';
  return {
    id: data.id,
    status,
    unsubscribedAt: status === 'unsubscribed' ? moment(data.unsubscribed_at) : null,
  };
}

/** MailerLite (https://developers.mailerlite.com). It has no tags: groups stand in, and joining one starts automations. */
export function createMailerLiteClient({
  fetch = globalThis.fetch,
  baseUrl = null,
  spacingMs = SPACING_MS,
}: ClientOptions = {}): MailingClients['mailerlite'] {
  return ({ apiKey }) => {
    const request = createRequest({
      fetch,
      baseUrl: `${baseUrl ?? BASE_URL}/api`,
      headers: { authorization: `Bearer ${apiKey}` },
      spacingMs,
    });
    const at = (id: string) => `/subscribers/${encodeURIComponent(id)}`;
    const groups = new Map<string, string>();

    const fields = new Map<string, string>();

    /** The group of exactly this name, or null; the service finds every name that contains it. */
    async function groupNamed(name: string): Promise<string | null> {
      const known = groups.get(name);
      if (known) return known;
      const query = new URLSearchParams({ 'filter[name]': name, limit: '100' });
      const { data } = found(await request(`/groups?${query}`, GROUPS));
      const id = data.find((group) => group.name === name)?.id ?? null;
      if (id) groups.set(name, id);
      return id;
    }

    async function groupId(name: string): Promise<string> {
      const known = await groupNamed(name);
      if (known) return known;
      const made = await request('/groups', GROUP, { method: 'POST', body: { name } });
      const { id } = found(made).data;
      groups.set(name, id);
      return id;
    }

    /** The key of the contact field of this name, made when there is none; the service makes keys from names. */
    async function fieldKey(name: string): Promise<string> {
      const known = fields.get(name);
      if (known) return known;
      const query = new URLSearchParams({ 'filter[keyword]': name, limit: '100' });
      const { data } = found(await request(`/fields?${query}`, FIELDS));
      const same = data.find((field) => field.name.toLowerCase() === name.toLowerCase());
      const body = { name, type: 'text' };
      const { key } =
        same ?? found(await request('/fields', ONE_FIELD, { method: 'POST', body })).data;
      fields.set(name, key);
      return key;
    }

    return {
      provider: 'mailerlite',
      check: async () => {
        const answer = await request('/subscribers?limit=0', z.object({ total: z.number() }));
        return { subscribers: found(answer).total, lists: [] };
      },
      find: async (by) => {
        const answer = await request(at('id' in by ? by.id : by.email), SUBSCRIBER);
        return answer && contactOf(answer);
      },
      subscribe: async ({ email, firstName, lastName }, { again }) => {
        const body = {
          email,
          fields: { name: firstName, last_name: lastName },
          ...(again ? { status: 'active', resubscribe: true } : {}),
        };
        const answer = found(await request('/subscribers', SUBSCRIBER, { method: 'POST', body }));
        return answer.data.id;
      },
      unsubscribe: async (id) => {
        await request(at(id), ANY, { method: 'PUT', body: { status: 'unsubscribed' } });
      },
      remove: async (id) => {
        // Forgetting also erases what the service keeps after a deletion (GDPR, within 30 days).
        await request(`${at(id)}/forget`, ANY, { method: 'POST' });
      },
      addTag: async (id, tag) => {
        const group = await groupId(tag);
        const joined = await request(`${at(id)}/groups/${encodeURIComponent(group)}`, ANY, {
          method: 'POST',
        });
        if (joined === null) throw new ProviderError('rejected', 'HTTP 404');
      },
      removeTag: async (id, tag) => {
        const group = await groupNamed(tag);
        if (!group) return;
        // Not in the group is as good as taken out of it.
        await request(`${at(id)}/groups/${encodeURIComponent(group)}`, ANY, { method: 'DELETE' });
      },
      setField: async (id, name, value) => {
        const body = { fields: { [await fieldKey(name)]: value } };
        found(await request(at(id), SUBSCRIBER, { method: 'PUT', body }));
      },
      tagsOf: async (id, tags) => {
        const answer = await request(at(id), SUBSCRIBER);
        const names = new Set(answer?.data.groups?.map(({ name }) => name));
        return tags.filter((tag) => names.has(tag));
      },
      createWebhook: async (url) => {
        const body = { name: 'OpenEduro', url, events: WEBHOOK_EVENTS, enabled: true };
        const { data } = found(await request('/webhooks', WEBHOOK, { method: 'POST', body }));
        return { id: data.id, secret: data.secret };
      },
      deleteWebhook: async (id) => {
        await request(`/webhooks/${encodeURIComponent(id)}`, ANY, { method: 'DELETE' });
      },
    };
  };
}
