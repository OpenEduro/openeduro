import { randomUUID } from 'node:crypto';
import { createFakturowniaClient } from './fakturownia';
import { createInfaktClient } from './infakt';
import type { ProviderClients } from './provider';
import { createWfirmaClient } from './wfirma';

/**
 * In-memory invoicing services for module and app tests (ADR 0033), like `createFakeBunny`: each answers the HTTP
 * requests its client sends (`fetch`, or `handle` for a stub server) the way the service's documentation describes,
 * keeps what it was sent (`requests`) and issues numbered documents. Tests make it fail on purpose (`failNext`).
 */

export interface FakeRequest {
  method: string;
  /** The host the request went to, e.g. `anna.fakturownia.pl`. */
  host: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * A forced answer for the next request: an HTTP status with a body, or no answer at all:
 * - `refused`: the connection was refused, so the request never reached the service;
 * - `network`: the connection failed for a reason fetch does not tell (it may have reached the service);
 * - `lost`: the service handled the request, but its answer was lost (the connection was reset);
 * - `timeout`: no answer in time (the service may have handled it).
 */
export type FakeFailure =
  { status: number; body?: unknown } | 'network' | 'refused' | 'lost' | 'timeout';

/** fetch's own errors: a TypeError whose cause carries the socket's code, or the timeout signal's DOMException. */
function fetchFailure(code: string | null): Error {
  return new TypeError(
    'fetch failed',
    code ? { cause: Object.assign(new Error(code), { code }) } : undefined,
  );
}

interface FakeService {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  handle(request: Request): Promise<Response>;
  requests: FakeRequest[];
  /** The next requests get these answers instead, in order. */
  failNext(...failures: FakeFailure[]): void;
}

type Json = Record<string, unknown>;

const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const record = (value: unknown): Json => (isRecord(value) ? value : {});
const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/** The parts every fake shares: recording requests and forced failures. */
function fakeService(
  route: (request: FakeRequest, url: URL) => Response | Promise<Response>,
): FakeService {
  const requests: FakeRequest[] = [];
  const failures: FakeFailure[] = [];
  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const raw = request.method === 'GET' ? '' : await request.text();
    const recorded: FakeRequest = {
      method: request.method,
      host: url.host,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: Object.fromEntries(request.headers),
      body: raw ? (JSON.parse(raw) as unknown) : undefined,
    };
    requests.push(recorded);
    const failure = failures.shift();
    if (failure === 'network') throw fetchFailure(null);
    if (failure === 'refused') throw fetchFailure('ECONNREFUSED');
    if (failure === 'timeout') {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    if (failure === 'lost') {
      await route(recorded, url);
      throw fetchFailure('ECONNRESET');
    }
    if (failure) return json(failure.body ?? {}, failure.status);
    return route(recorded, url);
  }
  return {
    handle,
    fetch: (input, init) => handle(new Request(input, init)),
    requests,
    failNext: (...next) => failures.push(...next),
  };
}

const today = () => new Date().toISOString().slice(0, 10);

/* ---------------------------------------------------------------- Fakturownia */

export interface FakeFakturownia extends FakeService {
  invoices: Map<number, Json>;
  /** `send_by_email` answers HTTP 200 with `"status":"error"` this many times (no KSeF number yet). */
  emailNotReady(times: number): void;
  emailed: number[];
}

/**
 * Fakturownia at `https://<prefix>.fakturownia.pl` (or any host in tests that set the base address), with a Bearer
 * token. `oid_unique` refuses a second invoice with the same `oid` (HTTP 422), as documented.
 */
export function createFakeFakturownia({
  prefix,
  apiToken,
}: {
  prefix: string;
  apiToken: string;
}): FakeFakturownia {
  const invoices = new Map<number, Json>();
  const emailed: number[] = [];
  let notReady = 0;
  let next = 1;
  const service = fakeService((request, url) => {
    const host = url.hostname.endsWith('.fakturownia.pl') ? url.hostname.split('.')[0] : prefix;
    if (host !== prefix) return json({ code: 'error', message: 'Not found' }, 404);
    if (request.headers.authorization !== `Bearer ${apiToken}`) {
      return json(
        { code: 'error', message: 'You must be logged in to gain access to the site' },
        401,
      );
    }
    const path = request.path;
    if (request.method === 'GET' && path === '/departments.json') {
      return json([{ id: 1, name: 'Firma', shortcut: 'Firma' }]);
    }
    if (request.method === 'GET' && path === '/invoices.json') {
      const oid = request.query.oid;
      return json([...invoices.values()].filter((invoice) => !oid || invoice.oid === oid));
    }
    if (request.method === 'POST' && path === '/invoices.json') {
      const invoice = record(record(request.body).invoice);
      const oid = text(invoice.oid);
      if (invoice.oid_unique === 'yes' && [...invoices.values()].some((item) => item.oid === oid)) {
        return json({ code: 'error', message: { oid: ['- jest już zajęte'] } }, 422);
      }
      const positions = Array.isArray(invoice.positions) ? invoice.positions : [];
      if (positions.length === 0) {
        return json({ code: 'error', message: { positions: ['- nie może być puste'] } }, 422);
      }
      const id = next;
      next += 1;
      const stored = {
        ...invoice,
        id,
        number: `${id}/12/2026`,
        token: `tok${id}abc`,
        view_url: `https://${prefix}.fakturownia.pl/invoice/tok${id}abc`,
      };
      invoices.set(id, stored);
      return json(stored, 201);
    }
    const email = path.match(/^\/invoices\/(\d+)\/send_by_email\.json$/);
    if (request.method === 'POST' && email) {
      const id = Number(email[1]);
      if (!invoices.has(id)) return json({ code: 'error', message: 'Not found' }, 404);
      if (notReady > 0) {
        notReady -= 1;
        return json({
          message: 'Faktura nie może zostać wysłana - brak numeru KSeF',
          status: 'error',
        });
      }
      emailed.push(id);
      return json({ status: 'ok' });
    }
    return json({ code: 'error', message: 'Not found' }, 404);
  });
  return {
    ...service,
    invoices,
    emailed,
    emailNotReady(times) {
      notReady = times;
    },
  };
}

/* ---------------------------------------------------------------------- inFakt */

interface InfaktTask {
  kind: 'invoice' | 'correction';
  body: Json;
  /** Polls still answered "processing". */
  pending: number;
  uuid: string | null;
  errors: Json | null;
}

export interface FakeInfakt extends FakeService {
  invoices: Map<string, Json>;
  corrections: Map<string, Json>;
  tasks: Map<string, InfaktTask>;
  /** New tasks stay "processing" for this many polls. */
  processingPolls(polls: number): void;
  /** The next task fails its processing (code 422 with errors). */
  failNextTask(): void;
  emailed: { uuid: string; recipient: string }[];
}

/**
 * An invoice's services as inFakt keeps them, with the net amount it worked out from each gross one. The fake rounds
 * it down, so tests can tell inFakt's own net from one worked out again from gross (rounded half up).
 */
function servicesWithNet(services: unknown): Json[] {
  return (Array.isArray(services) ? services : []).map((service) => {
    const line = record(service);
    const gross = Number(line.gross_price);
    const rate = Number(line.tax_symbol);
    const net = Number.isFinite(rate) ? Math.floor((gross * 100) / (100 + rate)) : gross;
    return { ...line, net_price: net };
  });
}

/**
 * inFakt's API v3 (`X-inFakt-ApiKey`): documents are created asynchronously, returning a task reference whose status
 * is polled until the document exists (processing codes 100, 120, 140, then 201 with its UUID, or 422).
 */
export function createFakeInfakt({ apiKey }: { apiKey: string }): FakeInfakt {
  const invoices = new Map<string, Json>();
  const corrections = new Map<string, Json>();
  const tasks = new Map<string, InfaktTask>();
  const emailed: { uuid: string; recipient: string }[] = [];
  let polls = 0;
  let failTask = false;
  let next = 1;

  const accept = (kind: InfaktTask['kind'], body: Json) => {
    const ref = randomUUID();
    tasks.set(ref, {
      kind,
      body,
      pending: polls,
      uuid: null,
      errors: failTask ? { base: ['Błąd'] } : null,
    });
    failTask = false;
    return json(
      {
        timestamps: { task_created_at: '2026-12-07 10:21:25 +0100' },
        invoice_task_reference_number: ref,
        processing_code: 100,
        processing_description: 'Zlecenie przyjęte',
      },
      201,
    );
  };
  const status = (kind: InfaktTask['kind'], ref: string) => {
    const task = tasks.get(ref);
    if (task?.kind !== kind) return json({ error: 'Not found' }, 404);
    const base = { invoice_task_reference_number: ref };
    if (task.pending > 0) {
      task.pending -= 1;
      return json({ ...base, processing_code: 140, processing_description: 'W trakcie' });
    }
    if (task.errors) {
      return json({ ...base, processing_code: 422, invoice_errors: task.errors });
    }
    if (!task.uuid) {
      task.uuid = randomUUID();
      const number = `${next}/12/2026`;
      next += 1;
      const body = record(task.body[kind === 'invoice' ? 'invoice' : 'corrective_invoice']);
      const document = {
        ...body,
        ...(kind === 'invoice' ? { services: servicesWithNet(body.services) } : {}),
        uuid: task.uuid,
        number,
        invoice_date: today(),
      };
      (kind === 'invoice' ? invoices : corrections).set(task.uuid, document);
    }
    return json({ ...base, processing_code: 201, invoice_uuid: task.uuid });
  };

  const service = fakeService((request) => {
    if (request.headers['x-infakt-apikey'] !== apiKey) {
      return json({ error: 'Unauthorized' }, 401);
    }
    const path = request.path.replace(/^\/api\/v3/, '');
    const body = record(request.body);
    if (request.method === 'GET' && path === '/account/details.json') {
      return json({ id: 1, email: 'konto@example.com' });
    }
    if (request.method === 'POST' && path === '/async/invoices.json')
      return accept('invoice', body);
    if (request.method === 'POST' && path === '/async/corrective_invoices.json') {
      return accept('correction', body);
    }
    const poll = path.match(/^\/async\/(invoices|corrective_invoices)\/status\/([^/]+)\.json$/);
    if (request.method === 'GET' && poll) {
      return status(poll[1] === 'invoices' ? 'invoice' : 'correction', poll[2] ?? '');
    }
    const show = path.match(/^\/(invoices|corrective_invoices)\/([^/]+)\.json$/);
    if (request.method === 'GET' && show) {
      const document = (show[1] === 'invoices' ? invoices : corrections).get(show[2] ?? '');
      return document ? json(document) : json({ error: 'Not found' }, 404);
    }
    const deliver = path.match(
      /^\/(invoices|corrective_invoices)\/([^/]+)\/deliver_via_email\.json$/,
    );
    if (request.method === 'POST' && deliver) {
      const uuid = deliver[2] ?? '';
      if (!(deliver[1] === 'invoices' ? invoices : corrections).has(uuid)) {
        return json({ error: 'Not found' }, 404);
      }
      emailed.push({ uuid, recipient: text(body.recipient) });
      return json(undefined, 202);
    }
    return json({ error: 'Not found' }, 404);
  });
  return {
    ...service,
    invoices,
    corrections,
    tasks,
    emailed,
    processingPolls(count) {
      polls = count;
    },
    failNextTask() {
      failTask = true;
    },
  };
}

/* ----------------------------------------------------------------------- wFirma */

export interface FakeWfirma extends FakeService {
  invoices: Map<string, Json>;
  emailed: { id: string; email: string }[];
}

/** The numbered branches of wFirma's JSON (`{"0": {"invoice": …}, "1": …}`) as a list. */
function numbered(branch: unknown, name: string): Json[] {
  return Object.entries(record(branch))
    .filter(([key]) => /^\d+$/.test(key))
    .map(([, value]) => record(record(value)[name]));
}

/**
 * wFirma's API (`api2.wfirma.pl`, `accessKey`/`secretKey`/`appKey` headers, `company_id`): HTTP 200 with the result
 * in `status.code` (`OK`, `AUTH`, `ERROR`…), and numbered record branches in JSON.
 */
export function createFakeWfirma(keys: {
  companyId: string;
  accessKey: string;
  secretKey: string;
  appKey: string;
}): FakeWfirma {
  const invoices = new Map<string, Json>();
  const emailed: { id: string; email: string }[] = [];
  let next = 1;
  let nextLine = 100;
  const status = (code: string, extra: Json = {}) => json({ ...extra, status: { code } });
  const one = (invoice: Json) => status('OK', { invoices: { 0: { invoice } } });

  const service = fakeService((request) => {
    const { headers, query } = request;
    if (
      headers.accesskey !== keys.accessKey ||
      headers.secretkey !== keys.secretKey ||
      headers.appkey !== keys.appKey
    ) {
      return status('AUTH');
    }
    if (query.company_id !== keys.companyId) return status('ACCESS DENIED');
    if (query.inputFormat !== 'json' || query.outputFormat !== 'json') return status('INPUT ERROR');
    const path = request.path;
    const body = record(record(request.body).invoices);
    if (path === `/companies/get/${keys.companyId}`) {
      return status('OK', { companies: { 0: { company: { id: keys.companyId, name: 'Firma' } } } });
    }
    if (path === '/invoices/find') {
      const condition = record(record(record(body.parameters).conditions).condition);
      const found = [...invoices.values()].filter(
        (invoice) => condition.field === 'id_external' && invoice.id_external === condition.value,
      );
      return status('OK', {
        invoices: {
          ...Object.fromEntries(found.map((invoice, index) => [index, { invoice }])),
          parameters: { total: found.length },
        },
      });
    }
    if (path === '/invoices/add') {
      const [invoice] = numbered(body, 'invoice');
      const lines = numbered(invoice?.invoicecontents, 'invoicecontent');
      if (!invoice || lines.length === 0) return status('ERROR');
      if (invoice.type === 'correction') {
        const parent = invoices.get(text(invoice.parent_id));
        if (!parent) return status('NOT FOUND');
      }
      const id = String(next);
      next += 1;
      const stored = {
        ...invoice,
        id,
        fullnumber: invoice.type === 'correction' ? `KOR ${id}/2026` : `FV ${id}/2026`,
        invoicecontents: Object.fromEntries(
          lines.map((line, index) => {
            nextLine += 1;
            return [index, { invoicecontent: { ...line, id: String(nextLine) } }];
          }),
        ),
      };
      invoices.set(id, stored);
      return one(stored);
    }
    const get = path.match(/^\/invoices\/get\/(\d+)$/);
    if (get) {
      const invoice = invoices.get(get[1] ?? '');
      return invoice ? one(invoice) : status('NOT FOUND');
    }
    const send = path.match(/^\/invoices\/send\/(\d+)$/);
    if (send) {
      const id = send[1] ?? '';
      if (!invoices.has(id)) return status('NOT FOUND');
      const parameters = numbered(body.parameters, 'parameter');
      const email = parameters.find((parameter) => parameter.name === 'email');
      emailed.push({ id, email: text(email?.value) });
      return status('OK');
    }
    return status('ACTION NOT FOUND');
  });
  return { ...service, invoices, emailed };
}

/* --------------------------------------------------------------------- all three */

/** Connections the fakes of {@link createFakeInvoicing} accept, as the settings would send them. */
export const FAKE_CONNECTIONS = {
  fakturownia: {
    provider: 'fakturownia',
    prefix: 'akademia-anny',
    apiToken: 'fakturownia-token-1',
  },
  infakt: { provider: 'infakt', apiKey: 'infakt-api-key-1', sandbox: false },
  wfirma: {
    provider: 'wfirma',
    companyId: '4711',
    accessKey: 'wfirma-access-1',
    secretKey: 'wfirma-secret-1',
    appKey: 'wfirma-app-key-1',
  },
} as const;

export interface FakeInvoicing {
  fakturownia: FakeFakturownia;
  infakt: FakeInfakt;
  wfirma: FakeWfirma;
  /** The real clients, talking to the fakes. */
  clients: ProviderClients;
}

/** The three services in memory, with clients pointed at them (the module's `deps.clients` in tests). */
export function createFakeInvoicing(): FakeInvoicing {
  const fakturownia = createFakeFakturownia(FAKE_CONNECTIONS.fakturownia);
  const infakt = createFakeInfakt(FAKE_CONNECTIONS.infakt);
  const wfirma = createFakeWfirma(FAKE_CONNECTIONS.wfirma);
  return {
    fakturownia,
    infakt,
    wfirma,
    clients: {
      fakturownia: createFakturowniaClient({ fetch: fakturownia.fetch }),
      infakt: createInfaktClient({ fetch: infakt.fetch }),
      wfirma: createWfirmaClient({ fetch: wfirma.fetch }),
    },
  };
}
