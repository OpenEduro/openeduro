// Bunny Stream's library API for e2e (ADR 0025): the video module's in-memory fake behind a small HTTP server, which
// the app reaches through BUNNY_STREAM_API_URL. Playwright starts it (playwright.config.ts) and waits for /health.
import { createServer, type IncomingMessage } from 'node:http';
import { createFakeBunny } from '@openeduro/video/testing';
import { BUNNY_LIBRARY } from './bunny-library';

const port = Number(process.env.E2E_BUNNY_PORT ?? 3102);
const origin = `http://localhost:${port}`;
const bunny = createFakeBunny(
  { libraryId: BUNNY_LIBRARY.libraryId, apiKey: BUNNY_LIBRARY.apiKey },
  { apiUrl: origin },
);

function headersOf(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    for (const each of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      headers.append(name, each);
    }
  }
  return headers;
}

async function bodyOf(request: IncomingMessage): Promise<string | undefined> {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
  // Bunny's API takes JSON only.
  return chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : undefined;
}

createServer((request, response) => {
  if (request.url === '/health') {
    response.writeHead(200).end('ok');
    return;
  }
  bodyOf(request)
    .then((body) =>
      bunny.handle(
        new Request(new URL(request.url ?? '/', origin), {
          method: request.method,
          headers: headersOf(request),
          body,
        }),
      ),
    )
    .then(async (answer) => {
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    })
    .catch(() => response.writeHead(500).end());
}).listen(port, () => {
  console.log(`Bunny stub listening on ${origin}`);
});
