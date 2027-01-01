// Google and Zoom for e2e (ADR 0059): the booking module's in-memory fake (`@openeduro/booking/testing`) behind a small
// HTTP server that the browser, the app and the worker reach through GOOGLE_CALENDAR_API_URL and ZOOM_API_URL (accepted
// on this machine only). Its consent screen says yes at once. It takes the fake's test keys and never sees a real one.
// The paths under /test/ stand in for what a spec cannot do through the app: what the creator does at Google itself.
import { createServer, type IncomingMessage } from 'node:http';
import { createFakeServices } from '@openeduro/booking/testing';

const port = Number(process.env.E2E_CALENDARS_PORT ?? 3108);
const origin = `http://localhost:${port}`;
const fake = createFakeServices();

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function answer(request: IncomingMessage): Promise<Response> {
  const url = new URL(request.url ?? '/', origin);
  const method = request.method ?? 'GET';
  const query = (name: string) => url.searchParams.get(name) ?? '';
  if (url.pathname === '/health') return new Response('ok');
  if (url.pathname === '/test/meetings') {
    return json({ google: fake.events(), zoom: fake.meetings() });
  }
  if (method === 'POST' && url.pathname === '/test/account') {
    fake.account(query('email'));
    return json({});
  }
  if (method === 'POST' && url.pathname === '/test/busy') {
    fake.addBusy(query('email'), new Date(query('from')), new Date(query('until')));
    return json({});
  }
  if (method === 'POST' && url.pathname === '/test/take-back') {
    fake.takeBack(query('email'));
    return json({});
  }
  const body = await bodyOf(request);
  const headers = new Headers();
  for (const [header, value] of Object.entries(request.headers)) {
    if (typeof value === 'string') headers.set(header, value);
  }
  return fake.handle(
    new Request(url, {
      method,
      headers,
      body: method === 'GET' || body.length === 0 ? undefined : new Uint8Array(body),
    }),
  );
}

createServer((request, response) => {
  answer(request)
    .then(async (answered) => {
      response
        .writeHead(answered.status, Object.fromEntries(answered.headers))
        .end(Buffer.from(await answered.arrayBuffer()));
    })
    .catch((error: unknown) => {
      console.error('calendars stub:', error instanceof Error ? error.message : 'unknown');
      response.destroy();
    });
}).listen(port, () => {
  console.log(`calendars stub listening on ${origin}`);
});
