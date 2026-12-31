// The mailing services' APIs for e2e (ADR 0049): the mailing module's in-memory fake (`@openeduro/mailing/testing`)
// behind a small HTTP server that the app and the worker reach through MAILERLITE_API_URL and ACTIVECAMPAIGN_API_URL
// (accepted on this machine only). It takes the fake's test keys and never sees a real one. The paths under /test/
// stand in for what a spec cannot do through the app: look at a person there, and unsubscribe them as they would.
import { createServer, type IncomingMessage } from 'node:http';
import { createFakeMailing } from '@openeduro/mailing/testing';

const port = Number(process.env.E2E_MAILING_PORT ?? 3107);
const origin = `http://localhost:${port}`;
const fake = createFakeMailing();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function answer(request: IncomingMessage): Promise<Response> {
  const url = new URL(request.url ?? '/', origin);
  const method = request.method ?? 'GET';
  const email = url.searchParams.get('email') ?? '';
  if (url.pathname === '/health') return new Response('ok');
  if (url.pathname === '/test/person') return json(fake.person(email));
  if (url.pathname === '/test/unsubscribe' && method === 'POST') {
    fake.change(email, 'unsubscribed');
    const call = fake.webhookCall(email, 'unsubscribe');
    const answered = await fetch(call.url, {
      method: 'POST',
      headers: call.headers,
      body: call.body,
    });
    return json({ status: answered.status });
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
      console.error('mailing stub:', error instanceof Error ? error.message : 'unknown');
      response.destroy();
    });
}).listen(port, () => {
  console.log(`mailing stub listening on ${origin}`);
});
