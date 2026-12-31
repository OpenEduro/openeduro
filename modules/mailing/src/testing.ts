import { createHmac } from 'node:crypto';
import { createActiveCampaignClient, SIGNATURE_HEADER } from './activecampaign';
import { createMailerLiteClient } from './mailerlite';
import type { Credentials, CredentialsOf, MailingClients } from './provider';

/**
 * In-memory mailing services for tests and the e2e stubs (ADR 0049): they answer as the services' documentation
 * describes and keep the people, tags and webhooks they are sent.
 */

export const FAKE_KEYS: { [P in Credentials['provider']]: CredentialsOf<P> } = {
  mailerlite: { provider: 'mailerlite', apiKey: 'ml-test-key' },
  activecampaign: {
    provider: 'activecampaign',
    account: 'anna',
    apiKey: 'ac-test-key',
    listId: '1',
  },
};

export type FakeFailure =
  | { status: number; body?: unknown; headers?: Record<string, string> }
  /** No answer. */
  | 'network'
  /** The service did what it was asked, but its answer was lost. */
  | 'lost';
type State = 'none' | 'active' | 'unsubscribed' | 'bounced';
export interface FakePerson {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  /** At MailerLite, or on the first list. */
  state: State;
  /** On ActiveCampaign's second list. */
  second: State;
  changedAt: Date;
  tags: string[];
  /** The contact fields filled in, by the field's id. */
  fields: Record<string, string>;
}

export interface FakeMailing {
  clients: MailingClients;
  handle(request: Request): Promise<Response>;
  /** `METHOD /path` of each request so far. */
  requests: string[];
  failNext(...failures: FakeFailure[]): void;
  person(email: string): Omit<FakePerson, 'id' | 'changedAt' | 'second' | 'fields'> | null;
  /** The person's contact fields, by name. */
  fields(email: string): Record<string, string>;
  people(): FakePerson[];
  /** The person's ActiveCampaign lists, by id. */
  lists(email: string): Record<string, State>;
  tags(): string[];
  fieldNames(): string[];
  /** As if the creator or the person did it at the service. */
  change(email: string, state: State): void;
  tag(email: string, name: string): void;
  webhooks(): { id: string; url: string }[];
  /** The call the service would make to its newest webhook. */
  webhookCall(
    email: string,
    type: 'unsubscribe' | 'bounce',
  ): { url: string; body: string; headers: Headers };
}

type Json = Record<string, unknown>;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(body === undefined || status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
const part = (body: Json, name: string): Json => (body[name] ?? {}) as Json;
const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export function createFakeMailing(): FakeMailing {
  let last = 0;
  const nextId = () => String((last += 1));
  const people = new Map<string, FakePerson>();
  const tags = new Map<string, string>();
  /** Contact fields: `key` is MailerLite's, `shown` whether ActiveCampaign shows it on the lists. */
  const fields = new Map<string, { name: string; key: string; shown: boolean }>();
  const hooks = new Map<string, { url: string; secret: string; provider: string }>();
  const failures: FakeFailure[] = [];
  const requests: string[] = [];

  const byEmail = (email: string) =>
    [...people.values()].find((person) => person.email === email.toLowerCase());
  const personAt = (key: string) => people.get(key) ?? byEmail(key);
  function put(email: string, firstName: unknown, lastName: unknown): FakePerson {
    const known = byEmail(email);
    const person: FakePerson = known ?? {
      id: nextId(),
      email: email.toLowerCase(),
      firstName: '',
      lastName: '',
      state: 'none',
      second: 'none',
      changedAt: new Date(),
      tags: [],
      fields: {},
    };
    if (typeof firstName === 'string') person.firstName = firstName;
    if (typeof lastName === 'string') person.lastName = lastName;
    people.set(person.id, person);
    return person;
  }
  function set(person: FakePerson, state: State): void {
    if (person.state !== state) person.changedAt = new Date();
    person.state = state;
  }
  function makeTag(name: string): string {
    const id = nextId();
    tags.set(id, name);
    return id;
  }
  const join = (person: FakePerson, id: string) => {
    if (!person.tags.includes(id)) person.tags.push(id);
  };
  const leave = (person: FakePerson, id: string) => {
    if (!person.tags.includes(id)) return false;
    person.tags = person.tags.filter((each) => each !== id);
    return true;
  };
  function makeField(name: string) {
    const id = nextId();
    const field = { name, key: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), shown: false };
    fields.set(id, field);
    return { id, ...field };
  }
  const missing = () => json({ message: 'Resource not found.' }, 404);

  function mailerLite(method: string, path: string, query: URLSearchParams, body: Json): Response {
    const resource = (person: FakePerson) => ({
      data: {
        id: person.id,
        email: person.email,
        status: person.state,
        unsubscribed_at:
          person.state === 'unsubscribed'
            ? person.changedAt.toISOString().slice(0, 19).replace('T', ' ')
            : null,
        fields: { name: person.firstName, last_name: person.lastName },
        groups: person.tags.map((id) => ({ id, name: tags.get(id) })),
      },
    });
    const [, kind = '', key = '', action = '', group = ''] = path
      .split('/')
      .map(decodeURIComponent);
    if (kind === 'subscribers' && !key) {
      if (method === 'GET') return json({ total: people.size });
      const fields = part(body, 'fields');
      const known = byEmail(text(body.email));
      if (known?.state === 'unsubscribed' && !(body.resubscribe && body.status === 'active')) {
        return json({ message: 'The subscriber is unsubscribed.' }, 422);
      }
      const person = put(text(body.email), fields.name, fields.last_name);
      if (person.state !== 'bounced') set(person, 'active');
      return json(resource(person), known ? 200 : 201);
    }
    if (kind === 'subscribers') {
      const person = personAt(key);
      if (!person) return missing();
      if (action === 'forget' && method === 'POST') {
        people.delete(person.id);
        return json({ message: 'Subscriber data will be completely deleted within 30 days.' });
      }
      if (action === 'groups' && method === 'POST') {
        if (!tags.has(group)) return missing();
        join(person, group);
        return json({ data: { id: group, name: tags.get(group) } });
      }
      if (action === 'groups' && method === 'DELETE') {
        return leave(person, group) ? json(undefined, 204) : missing();
      }
      if (method === 'PUT' && body.status === 'unsubscribed') set(person, 'unsubscribed');
      if (method === 'PUT') {
        for (const [fieldKey, value] of Object.entries(part(body, 'fields'))) {
          const id = [...fields].find(([, { key: own }]) => own === fieldKey)?.[0];
          // The service passes over a field it does not know.
          if (id) person.fields[id] = text(value);
        }
      }
      return json(resource(person));
    }
    if (kind === 'fields') {
      if (method === 'GET') {
        const wanted = (query.get('filter[keyword]') ?? '').toLowerCase();
        const all = [...fields].map(([id, { name, key: own }]) => ({ id, name, key: own }));
        return json({ data: all.filter(({ name }) => name.toLowerCase().includes(wanted)) });
      }
      const { id, name, key: own } = makeField(text(body.name));
      return json({ data: { id, name, key: own, type: body.type } }, 201);
    }
    if (kind === 'groups') {
      const groups = [...tags].map(([id, name]) => ({ id, name }));
      if (method === 'GET') {
        const wanted = query.get('filter[name]') ?? '';
        return json({ data: groups.filter(({ name }) => name.includes(wanted)) });
      }
      const name = text(body.name);
      if (groups.some((each) => each.name === name)) {
        return json({ message: 'The name has already been taken.' }, 422);
      }
      return json({ data: { id: makeTag(name), name } }, 201);
    }
    if (kind === 'webhooks') {
      if (method === 'DELETE') return hooks.delete(key) ? json(undefined, 204) : missing();
      const id = nextId();
      const secret = `secret-${id}`;
      hooks.set(id, { url: text(body.url), secret, provider: 'mailerlite' });
      return json({ data: { id, url: body.url, secret, enabled: true } });
    }
    return missing();
  }

  function activeCampaign(
    method: string,
    path: string,
    query: URLSearchParams,
    body: Json,
  ): Response {
    const resource = (person: FakePerson) => ({
      id: person.id,
      email: person.email,
      firstName: person.firstName,
      lastName: person.lastName,
      bounced_hard: person.state === 'bounced' ? '1' : '0',
    });
    const [, kind = '', key = '', action = ''] = path.split('/').map(decodeURIComponent);
    if (kind === 'contact' && key === 'sync') {
      const contact = part(body, 'contact');
      const known = byEmail(text(contact.email));
      const person = put(text(contact.email), contact.firstName, contact.lastName);
      return json({ contact: resource(person) }, known ? 200 : 201);
    }
    if (kind === 'contacts' && !key) {
      const email = query.get('email');
      const contacts = [...people.values()].filter((each) => !email || each.email === email);
      return json({
        contacts: contacts.map(resource),
        meta: { total: String(contacts.length) },
      });
    }
    if (kind === 'contacts') {
      const person = people.get(key);
      if (!person) return missing();
      if (method === 'DELETE') {
        people.delete(key);
        return json({});
      }
      if (action === 'contactLists') {
        const codes = { none: '', active: '1', unsubscribed: '2', bounced: '3' };
        const contactLists = [person.state, person.second].flatMap((state, index) => {
          const udate = state === 'active' ? null : person.changedAt.toISOString();
          const list = String(index + 1);
          return state === 'none' ? [] : [{ contact: key, list, status: codes[state], udate }];
        });
        return json({ contactLists });
      }
      if (action === 'contactTags') {
        return json({
          contactTags: person.tags.map((tag) => ({ id: `${key}-${tag}`, contact: key, tag })),
        });
      }
      return json({ contact: resource(person) });
    }
    if (kind === 'contactLists') {
      const membership = part(body, 'contactList');
      const person = people.get(text(membership.contact));
      const list = text(membership.list);
      if (!person || !['1', '2'].includes(list)) return missing();
      const state = membership.status === 1 ? 'active' : 'unsubscribed';
      if (list === '1') set(person, state);
      else person.second = state;
      return json({ contactList: membership });
    }
    if (kind === 'lists') {
      return json({
        lists: [
          { id: '1', name: 'Newsletter' },
          { id: '2', name: 'Klienci' },
        ],
        meta: { total: '2' },
      });
    }
    if (kind === 'tags' && method === 'GET') {
      const wanted = query.get('filters[tag]')?.toLowerCase();
      const found = [...tags].filter(([, tag]) => tag.toLowerCase() === wanted);
      return json({ tags: found.map(([id, tag]) => ({ id, tag })) });
    }
    if (kind === 'tags') {
      const name = text(part(body, 'tag').tag);
      return json({ tag: { id: makeTag(name), tag: name } }, 201);
    }
    if (kind === 'fields' && method === 'GET') {
      const wanted = query.get('filters[title]')?.toLowerCase();
      const same = [...fields].filter(([, { name }]) => name.toLowerCase() === wanted);
      return json({ fields: same.map(([id, { name }]) => ({ id, title: name })) });
    }
    if (kind === 'fields') {
      const { id, name } = makeField(text(part(body, 'field').title));
      return json({ field: { id, title: name } }, 201);
    }
    if (kind === 'fieldRels') {
      const field = fields.get(text(part(body, 'fieldRel').field));
      if (!field) return missing();
      field.shown = true;
      return json({ fieldRel: part(body, 'fieldRel') }, 201);
    }
    if (kind === 'fieldValues') {
      const given = part(body, 'fieldValue');
      const person = people.get(text(given.contact));
      if (!person || !fields.get(text(given.field))?.shown) return missing();
      person.fields[text(given.field)] = text(given.value);
      return json({ fieldValue: given }, 201);
    }
    if (kind === 'contactTags' && method === 'DELETE') {
      const [contact = '', tag = ''] = key.split('-');
      const person = people.get(contact);
      return person && leave(person, tag) ? json({}) : missing();
    }
    if (kind === 'contactTags') {
      const link = part(body, 'contactTag');
      const person = people.get(text(link.contact));
      if (!person || !tags.has(text(link.tag))) return missing();
      join(person, text(link.tag));
      return json({ contactTag: link }, 201);
    }
    if (kind === 'webhooks') {
      if (method === 'DELETE') return hooks.delete(key) ? json({}) : missing();
      const webhook = part(body, 'webhook');
      const [header] = webhook.headers as { value: string }[];
      const id = nextId();
      hooks.set(id, {
        url: text(webhook.url),
        secret: header?.value ?? '',
        provider: 'activecampaign',
      });
      return json({ webhook: { id } }, 201);
    }
    return missing();
  }

  function route(url: URL, method: string, headers: Headers, body: Json): Response {
    if (url.pathname.startsWith('/api/3/')) {
      if (headers.get('api-token') !== FAKE_KEYS.activecampaign.apiKey) return json({}, 403);
      return activeCampaign(method, url.pathname.slice('/api/3'.length), url.searchParams, body);
    }
    if (headers.get('authorization') !== `Bearer ${FAKE_KEYS.mailerlite.apiKey}`) {
      return json({ message: 'Unauthenticated.' }, 401);
    }
    return mailerLite(method, url.pathname.slice('/api'.length), url.searchParams, body);
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const raw = request.method === 'GET' ? '' : await request.text();
    requests.push(`${request.method} ${url.pathname}`);
    const failure = failures.shift();
    if (failure === 'network') throw new TypeError('fetch failed');
    if (failure && failure !== 'lost') {
      return json(failure.body ?? {}, failure.status, failure.headers);
    }
    const body = raw ? (JSON.parse(raw) as Json) : {};
    const answered = route(url, request.method, request.headers, body);
    if (failure === 'lost') throw new TypeError('fetch failed');
    return answered;
  }

  const options = {
    fetch: (input: string, init?: RequestInit) => handle(new Request(input, init)),
    spacingMs: 0,
  };
  const required = (email: string): FakePerson => {
    const person = byEmail(email);
    if (!person) throw new Error('The service knows no such person');
    return person;
  };
  return {
    clients: {
      mailerlite: createMailerLiteClient(options),
      activecampaign: createActiveCampaignClient(options),
    },
    handle,
    requests,
    failNext: (...next) => void failures.push(...next),
    person: (email) => {
      const person = byEmail(email);
      if (!person) return null;
      const { firstName, lastName, state } = person;
      return {
        email: person.email,
        firstName,
        lastName,
        state,
        tags: person.tags.map((id) => tags.get(id) ?? ''),
      };
    },
    fields: (email) =>
      Object.fromEntries(
        Object.entries(required(email).fields).map(([id, value]) => [
          fields.get(id)?.name ?? '',
          value,
        ]),
      ),
    people: () => [...people.values()],
    lists: (email) => {
      const { state, second } = required(email);
      return Object.fromEntries(
        [state, second].flatMap((each, index) => (each === 'none' ? [] : [[index + 1, each]])),
      );
    },
    tags: () => [...tags.values()],
    fieldNames: () => [...fields.values()].map(({ name }) => name),
    change: (email, state) => set(required(email), state),
    tag: (email, name) => {
      const id = [...tags].find(([, tag]) => tag === name)?.[0] ?? makeTag(name);
      join(required(email), id);
    },
    webhooks: () => [...hooks].map(([id, { url }]) => ({ id, url })),
    webhookCall: (email, type) => {
      const person = required(email);
      const hook = [...hooks.values()].at(-1);
      if (!hook) throw new Error('No webhook is registered');
      const mailerLiteCall = hook.provider === 'mailerlite';
      const body = mailerLiteCall
        ? JSON.stringify({
            id: person.id,
            email: person.email,
            event: type === 'bounce' ? 'subscriber.bounced' : 'subscriber.unsubscribed',
          })
        : new URLSearchParams({
            type,
            'contact[id]': person.id,
            'contact[email]': person.email,
          }).toString();
      const signature = createHmac('sha256', hook.secret).update(body).digest('hex');
      const headers = new Headers({
        [mailerLiteCall ? 'signature' : SIGNATURE_HEADER]: signature,
      });
      return { url: hook.url, body, headers };
    },
  };
}
