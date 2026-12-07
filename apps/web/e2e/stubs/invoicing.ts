// The invoicing services' APIs for e2e (ADR 0033): Fakturownia, inFakt or wFirma, one per process (`tsx
// e2e/stubs/invoicing.ts <service>`), each the invoicing module's in-memory fake (`@openeduro/invoicing/testing`) behind
// a small HTTP server that the app and the worker reach through FAKTUROWNIA_API_URL, INFAKT_API_URL or WFIRMA_API_URL
// (accepted on this machine only). Playwright starts them (playwright.config.ts) and waits for /health. They accept the
// fakes' test keys (FAKE_CONNECTIONS) and never see a real one. The e2e-only paths under /test/ stand in for what a
// spec cannot do through the app: read what the service issued, make it refuse new documents for a while, and leave
// the next creation in doubt (a 502 that may have come after the service handled it).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import {
  FAKE_CONNECTIONS,
  createFakeFakturownia,
  createFakeInfakt,
  createFakeWfirma,
} from '@openeduro/invoicing/testing';

const SERVICES = {
  fakturownia: {
    port: Number(process.env.E2E_FAKTUROWNIA_PORT ?? 3104),
    create: () => createFakeFakturownia(FAKE_CONNECTIONS.fakturownia),
    /** Creating an invoice or a correction. */
    creates: (method: string, path: string) => method === 'POST' && path === '/invoices.json',
    refusal: () => json({ code: 'error', message: { base: ['Odrzucono (e2e)'] } }, 422),
  },
  infakt: {
    port: Number(process.env.E2E_INFAKT_PORT ?? 3105),
    create: () => createFakeInfakt(FAKE_CONNECTIONS.infakt),
    creates: (method: string, path: string) =>
      method === 'POST' && /^\/api\/v3\/async\/(invoices|corrective_invoices)\.json$/.test(path),
    refusal: () => json({ errors: { base: ['Odrzucono (e2e)'] } }, 422),
  },
  wfirma: {
    port: Number(process.env.E2E_WFIRMA_PORT ?? 3106),
    create: () => createFakeWfirma(FAKE_CONNECTIONS.wfirma),
    creates: (method: string, path: string) => method === 'POST' && path === '/invoices/add',
    refusal: () => json({ status: { code: 'ERROR' } }),
  },
} as const;

type ServiceName = keyof typeof SERVICES;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const name = process.argv[2];
if (!name || !(name in SERVICES)) {
  console.error(`Usage: tsx e2e/stubs/invoicing.ts <${Object.keys(SERVICES).join('|')}>`);
  process.exit(1);
}
const service = SERVICES[name as ServiceName];
const fake = service.create();
const origin = `http://localhost:${service.port}`;
/** While on, new documents are refused as the service refuses them (`POST /test/reject`). */
let rejecting = false;
/** The next creation is answered 502 and creates nothing (`POST /test/ambiguous`): the app cannot tell. */
let ambiguousNext = false;

/** What the service issued so far, for the specs: its invoices (and inFakt's corrections). */
function issued(): unknown[] {
  if ('corrections' in fake) {
    return [...fake.invoices.values(), ...fake.corrections.values()];
  }
  return [...fake.invoices.values()];
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function answer(request: IncomingMessage): Promise<Response> {
  const url = new URL(request.url ?? '/', origin);
  const method = request.method ?? 'GET';
  const body = await bodyOf(request);
  if (url.pathname === '/health') return new Response('ok');
  if (url.pathname === '/test/documents' && method === 'GET') return json(issued());
  if (url.pathname === '/test/reject' && method === 'POST') {
    rejecting = (JSON.parse(body.toString('utf8') || '{}') as { on?: unknown }).on === true;
    return json({ rejecting });
  }
  if (url.pathname === '/test/ambiguous' && method === 'POST') {
    ambiguousNext = true;
    return json({ ambiguousNext });
  }
  if (rejecting && service.creates(method, url.pathname)) return service.refusal();
  if (ambiguousNext && service.creates(method, url.pathname)) {
    ambiguousNext = false;
    return json({ error: 'Bad Gateway (e2e)' }, 502);
  }
  const headers = new Headers();
  for (const [header, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(header, value);
  }
  return fake.handle(
    new Request(url, {
      method,
      headers,
      body:
        method === 'GET' || method === 'HEAD' || body.length === 0
          ? undefined
          : new Uint8Array(body),
    }),
  );
}

async function send(response: ServerResponse, answered: Response): Promise<void> {
  const headers: Record<string, string> = {};
  answered.headers.forEach((value, header) => {
    headers[header] = value;
  });
  response.writeHead(answered.status, headers).end(Buffer.from(await answered.arrayBuffer()));
}

createServer((request, response) => {
  answer(request)
    .then((answered) => send(response, answered))
    .catch((error: unknown) => {
      // The fakes throw for "no answer" (`failNext('network')`): the connection just ends.
      console.error(`${name} stub:`, error instanceof Error ? error.message : 'unknown');
      response.destroy();
    });
}).listen(service.port, () => {
  console.log(`${name} stub listening on ${origin}`);
});
