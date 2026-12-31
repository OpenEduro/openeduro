import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createRequest, found, type ClientOptions } from './http';
import type { MailingClients, RemoteContact } from './provider';
import { ACTIVECAMPAIGN_HOST } from './rules';

/** 5 requests a second; a little is left for the settings screen. */
const SPACING_MS = 250;
const LISTS_MAX = 100;
/** The header of a webhook's signature, named when it is registered. */
export const SIGNATURE_HEADER = 'x-openeduro-signature';

const ID = z.union([z.string().min(1), z.number()]).transform(String);
const COUNT = z.union([z.string(), z.number()]).transform(Number).pipe(z.number());
const ANY = z.unknown();
const TOTAL = z.object({ total: COUNT });

const CONTACT = z.object({ id: ID, bounced_hard: COUNT.nullish() });
const CONTACTS = z.object({ contacts: z.array(CONTACT), meta: TOTAL });
const ONE_CONTACT = z.object({ contact: CONTACT });
const MEMBERSHIPS = z.object({
  contactLists: z.array(z.object({ list: ID, status: ID, udate: z.string().nullish() })),
});
const LISTS = z.object({ lists: z.array(z.object({ id: ID, name: z.string() })) });
const TAGS = z.object({ tags: z.array(z.object({ id: ID, tag: z.string() })) });
const ONE_TAG = z.object({ tag: z.object({ id: ID }) });
const CONTACT_TAGS = z.object({ contactTags: z.array(z.object({ id: ID, tag: ID })) });
const FIELD = z.object({ id: ID, title: z.string() });
const FIELDS = z.object({ fields: z.array(FIELD) });
const ONE_FIELD = z.object({ field: FIELD });
const WEBHOOK = z.object({ webhook: z.object({ id: ID }) });

const SUBSCRIBED = 1;
const UNSUBSCRIBED = 2;
const BOUNCED = '3';

function moment(value: string | null | undefined): Date | null {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

/**
 * ActiveCampaign, API v3 (https://developers.activecampaign.com). People are subscribed per list, so the creator picks
 * one. Its own address is built from the account's name only (`ACCOUNT_SCHEMA`).
 */
export function createActiveCampaignClient({
  fetch = globalThis.fetch,
  baseUrl = null,
  spacingMs = SPACING_MS,
}: ClientOptions = {}): MailingClients['activecampaign'] {
  return ({ account, apiKey, listId }) => {
    const request = createRequest({
      fetch,
      baseUrl: `${baseUrl ?? `https://${account}.${ACTIVECAMPAIGN_HOST}`}/api/3`,
      headers: { 'api-token': apiKey },
      spacingMs,
    });
    const at = (id: string) => `/contacts/${encodeURIComponent(id)}`;
    const tagIds = new Map<string, string>();

    /** The tag's id, or null when there is none; the service tells no case apart. */
    async function tagId(name: string): Promise<string | null> {
      const known = tagIds.get(name);
      if (known) return known;
      const query = new URLSearchParams({ 'filters[tag]': name, limit: '100' });
      const { tags } = found(await request(`/tags?${query}`, TAGS));
      const id = tags.find(({ tag }) => tag.toLowerCase() === name.toLowerCase())?.id ?? null;
      if (id) tagIds.set(name, id);
      return id;
    }

    const fieldIds = new Map<string, string>();
    /** The contact field of this title, made when there is none, and shown on every list. */
    async function fieldId(title: string): Promise<string> {
      const known = fieldIds.get(title);
      if (known) return known;
      const query = new URLSearchParams({ 'filters[title]': title, limit: '100' });
      const { fields } = found(await request(`/fields?${query}`, FIELDS));
      const same = fields.find((field) => field.title.toLowerCase() === title.toLowerCase());
      const field = { type: 'text', title, visible: 1 };
      const { id } =
        same ??
        found(await request('/fields', ONE_FIELD, { method: 'POST', body: { field } })).field;
      // Again for a field that is there: it may have been made without an answer. `relid` 0 is every list.
      const fieldRel = { field: id, relid: 0 };
      found(await request('/fieldRels', z.object({}), { method: 'POST', body: { fieldRel } }));
      fieldIds.set(title, id);
      return id;
    }

    const setStatus = async (contact: string, list: string, status: number) => {
      const body = { contactList: { list, contact, status } };
      return request('/contactLists', ANY, { method: 'POST', body });
    };

    return {
      provider: 'activecampaign',
      check: async () => {
        const people = found(await request('/contacts?limit=1', CONTACTS));
        const { lists } = found(await request(`/lists?limit=${LISTS_MAX}`, LISTS));
        return { subscribers: people.meta.total, lists };
      },
      find: async (by, lists = []): Promise<RemoteContact | null> => {
        const contact =
          'id' in by
            ? (await request(at(by.id), ONE_CONTACT))?.contact
            : found(
                await request(`/contacts?${new URLSearchParams({ email: by.email })}`, CONTACTS),
              ).contacts[0];
        if (!contact) return null;
        const memberships = await request(`${at(contact.id)}/contactLists`, MEMBERSHIPS);
        const on = (list: string) => memberships?.contactLists.find((each) => each.list === list);
        // Whoever left a list they were put on before does not want the next one either.
        const own =
          on(listId) ?? lists.map(on).find((each) => each?.status === String(UNSUBSCRIBED));
        if (own?.status === BOUNCED || (contact.bounced_hard ?? 0) > 0) {
          return { id: contact.id, status: 'bounced', unsubscribedAt: null };
        }
        if (own?.status === String(UNSUBSCRIBED)) {
          return { id: contact.id, status: 'unsubscribed', unsubscribedAt: moment(own.udate) };
        }
        return { id: contact.id, status: own ? 'active' : 'none', unsubscribedAt: null };
      },
      subscribe: async ({ email, firstName, lastName }) => {
        const body = { contact: { email, firstName, lastName } };
        const { contact } = found(
          await request('/contact/sync', ONE_CONTACT, { method: 'POST', body }),
        );
        found(await setStatus(contact.id, listId, SUBSCRIBED));
        return contact.id;
      },
      unsubscribe: async (id, lists = []) => {
        for (const list of new Set([listId, ...lists])) await setStatus(id, list, UNSUBSCRIBED);
      },
      remove: async (id) => {
        await request(at(id), ANY, { method: 'DELETE' });
      },
      addTag: async (id, name) => {
        let tag = await tagId(name);
        if (!tag) {
          const body = { tag: { tag: name, tagType: 'contact', description: '' } };
          tag = found(await request('/tags', ONE_TAG, { method: 'POST', body })).tag.id;
          tagIds.set(name, tag);
        }
        const body = { contactTag: { contact: id, tag } };
        found(await request('/contactTags', z.object({}), { method: 'POST', body }));
      },
      removeTag: async (id, name) => {
        const tag = await tagId(name);
        if (!tag) return;
        const answer = await request(`${at(id)}/contactTags`, CONTACT_TAGS);
        const link = answer?.contactTags.find((each) => each.tag === tag);
        if (!link) return;
        await request(`/contactTags/${encodeURIComponent(link.id)}`, ANY, { method: 'DELETE' });
      },
      setField: async (id, name, value) => {
        // Writes over the value that is there.
        const fieldValue = { contact: id, field: await fieldId(name), value };
        const body = { fieldValue };
        found(await request('/fieldValues', z.object({}), { method: 'POST', body }));
      },
      tagsOf: async (id, tags) => {
        const answer = await request(`${at(id)}/contactTags`, CONTACT_TAGS);
        const ids = new Set(answer?.contactTags.map(({ tag }) => tag));
        const has: string[] = [];
        for (const name of ids.size > 0 ? tags : []) {
          const tag = await tagId(name);
          if (tag && ids.has(tag)) has.push(name);
        }
        return has;
      },
      createWebhook: async (url) => {
        const secret = randomBytes(32).toString('hex');
        const webhook = {
          name: 'OpenEduro',
          url,
          events: ['unsubscribe', 'bounce'],
          // Not `api`: what OpenEduro itself changes comes back to nobody.
          sources: ['public', 'admin', 'system'],
          headers: [{ name: SIGNATURE_HEADER, value: secret, is_signature: true }],
        };
        const answer = found(
          await request('/webhooks', WEBHOOK, { method: 'POST', body: { webhook } }),
        );
        return { id: answer.webhook.id, secret };
      },
      deleteWebhook: async (id) => {
        await request(`/webhooks/${encodeURIComponent(id)}`, ANY, { method: 'DELETE' });
      },
    };
  };
}
