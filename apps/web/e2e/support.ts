import { crc32, deflateSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

/**
 * Waits for an email to `to` in Mailpit whose link matches `linkPath`, and returns that link. Matching on the
 * link, not the subject, keeps the test independent of DEFAULT_LOCALE.
 */
export async function emailedLink(
  request: APIRequestContext,
  to: string,
  linkPath: RegExp,
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const search = await request.get(`${MAILPIT_URL}/api/v1/search`, {
      params: { query: `to:"${to}"` },
    });
    expect(search.ok(), `Mailpit search failed (${search.status()}); is Mailpit running?`).toBe(
      true,
    );
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    for (const { ID } of messages) {
      const message = await request.get(`${MAILPIT_URL}/api/v1/message/${ID}`);
      const { Text } = (await message.json()) as { Text: string };
      const link = Text.match(/https?:\/\/\S+/)?.[0];
      if (link && linkPath.test(link)) return link;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No email with a link matching ${linkPath} for ${to}`);
}

/** Waits for an email to `to` in Mailpit whose subject matches, for messages without a link to follow. */
export async function emailedSubject(
  request: APIRequestContext,
  to: string,
  subject: RegExp,
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const search = await request.get(`${MAILPIT_URL}/api/v1/search`, {
      params: { query: `to:"${to}"` },
    });
    expect(search.ok(), `Mailpit search failed (${search.status()}); is Mailpit running?`).toBe(
      true,
    );
    const { messages } = (await search.json()) as { messages: { Subject: string }[] };
    const found = messages.find((message) => subject.test(message.Subject));
    if (found) return found.Subject;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No email with a subject matching ${subject} for ${to}`);
}

/**
 * The newest email to `to` whose subject matches: its text and its first link. Waits up to `timeoutMs`, as emails
 * from the worker's jobs (e.g. a student's welcome) take a moment.
 */
export async function emailWithSubject(
  request: APIRequestContext,
  to: string,
  subject: RegExp,
  timeoutMs = 30_000,
): Promise<{ subject: string; text: string; link: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const search = await request.get(`${MAILPIT_URL}/api/v1/search`, {
      params: { query: `to:"${to}"` },
    });
    expect(search.ok(), `Mailpit search failed (${search.status()}); is Mailpit running?`).toBe(
      true,
    );
    const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
    // Mailpit lists the newest first.
    const found = messages.find((message) => subject.test(message.Subject));
    if (found) {
      const message = await request.get(`${MAILPIT_URL}/api/v1/message/${found.ID}`);
      const { Text } = (await message.json()) as { Text: string };
      return { subject: found.Subject, text: Text, link: Text.match(/https?:\/\/\S+/)?.[0] ?? '' };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No email with a subject matching ${subject} for ${to}`);
}

/** No WCAG 2.2 AA violations in light and in dark mode. */
export async function expectAccessible(page: Page, label: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    // Switching the scheme on a loaded page starts colour transitions; measure the final colours.
    await page.evaluate(() =>
      Promise.all(
        // A transition that another one replaces is cancelled, which rejects its promise.
        document.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
      ),
    );
    const result = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    // The ids and the offending elements, so a failure says what to fix.
    const violations = result.violations.map(
      (v) => `${v.id}: ${v.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    );
    expect(violations, `${label} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/**
 * Waits until React has hydrated the element, so its handlers run. A click that lands before that is lost (React does
 * not replay a form submission), and a test is quicker than any person. Reads React's own marker on the element.
 */
export async function hydrated(locator: Locator): Promise<void> {
  await expect
    .poll(() =>
      locator.evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith('__reactProps$')),
      ),
    )
    .toBe(true);
}

/** The page's own alerts; Next.js keeps an (empty) route announcer with the same role. */
export const alertBox = (page: Page) =>
  page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'));

/**
 * A random client IP per test from the IPv6 documentation range (2001:db8::/32). Rate-limit entries live for
 * 15 minutes, so reruns must not reuse an address; the random part sits in the /64 prefix because Better Auth
 * groups IPv6 clients by /64. The app trusts the local proxy hop via TRUSTED_PROXIES in e2e.
 */
export function clientIp(): string {
  const group = () => Math.floor(Math.random() * 0xffff).toString(16);
  return `2001:db8:${group()}:${group()}::1`;
}

/** The demo creator from `pnpm db:seed` (CLAUDE.md, Commands). */
export const ANNA = { email: 'anna@example.com', password: 'Demo12345!' } as const;

/** The demo student of Akademia Anny from `pnpm db:seed` (PLAN 2.3a). */
export const TOMASZ = { email: 'tomasz@example.com', password: 'Demo12345!' } as const;

/**
 * The student area of the demo platform: its address on the app's domain (PLATFORM_DOMAIN in local.sh, ADR 0028),
 * e.g. `http://akademia-anny.localhost:3100`. Chromium resolves `*.localhost` to this machine itself.
 */
export function demoStudentArea(baseURL: string | undefined): string {
  const url = new URL(baseURL ?? 'http://localhost:3100');
  return `${url.protocol}//akademia-anny.${url.host}`;
}

/** Signs the page's browser context in through the auth API: faster than the login screen, which has its own spec. */
export async function signInAsAnna(page: Page, baseURL: string | undefined): Promise<void> {
  const response = await page.request.post('/api/auth/sign-in/email', {
    data: ANNA,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** A file made in the test, with its name and type. */
type MadeFile = { name: string; mimeType: string; buffer: Buffer };

/** Clicks what opens the file chooser (a button, as a person would) and picks the files: paths or made files. */
export async function chooseFiles(
  page: Page,
  opener: Locator,
  files: string | MadeFile | MadeFile[],
): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await opener.click();
  await (await chooser).setFiles(files);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A real PNG of one colour (8-bit RGB), e.g. a logo of a given size. */
export function pngImage(width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  // Each row: filter 0, then its pixels.
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x4f)]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
