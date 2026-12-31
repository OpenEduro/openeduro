import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Page,
} from '@playwright/test';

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
 * The newest email to `to` whose subject matches: its text, its HTML (empty for plain-text emails) and its first link. Waits up to `timeoutMs`, as emails
 * from the worker's jobs (e.g. a student's welcome) take a moment.
 */
export async function emailWithSubject(
  request: APIRequestContext,
  to: string,
  subject: RegExp,
  timeoutMs = 30_000,
): Promise<{ subject: string; text: string; html: string; link: string }> {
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
      const { Text, HTML } = (await message.json()) as { Text: string; HTML: string };
      return {
        subject: found.Subject,
        text: Text,
        html: HTML,
        link: Text.match(/https?:\/\/\S+/)?.[0] ?? '',
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No email with a subject matching ${subject} for ${to}`);
}

/** No WCAG 2.2 AA violations in light and in dark mode. */
export async function expectAccessible(page: Page, label: string): Promise<void> {
  // The pointer leaves whatever it clicked last: a save that scrolled the page to its first error moves the button
  // from under it, and the button's hover colour would still be fading out while the colours are measured.
  await page.mouse.move(0, 0);
  // While a navigation inside the app finishes, the page has no title for a moment.
  await expect(page).toHaveTitle(/\S/);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    // Switching the scheme on a loaded page starts colour transitions; measure the final colours. Two frames first,
    // so transitions the pointer or the scheme just started have begun.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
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

// ---- Courses and students (PLAN 2.3) ------------------------------------------------------------------------------

const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;
const LESSON_EDITOR_URL = /\/lessons\/[0-9a-f-]{36}$/;

/** A new address for this run; a student's name starts as the part before the @. */
export function newStudent(run: string, name: string): { email: string; name: string } {
  const local = `${name}-${run}-${randomUUID().slice(0, 4)}`;
  return { email: `${local}@example.com`, name: local };
}

/**
 * Creates a course through the NewCourse screen and returns its id. "Kurs wideo" gives 3 modules and 6 video lessons
 * here: its quiz has no questions yet, which would keep the course from being published (quizzes.spec.ts), so it goes.
 */
export async function newCourse(
  page: Page,
  title: string,
  slug: string,
  start: 'empty' | 'video' = 'empty',
): Promise<string> {
  await page.goto('/admin/courses/new');
  const create = page.getByRole('button', { name: 'Utwórz kurs' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa kursu' }).fill(title);
  await page.getByRole('textbox', { name: 'Adres kursu' }).fill(slug);
  if (start === 'video') await page.getByRole('radio', { name: /^Kurs wideo/ }).click();
  await create.click();
  await expect(page).toHaveURL(COURSE_URL);
  const courseId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  if (start === 'video') {
    await page.getByRole('link', { name: /Sprawdź się/ }).click();
    await expect(page).toHaveURL(LESSON_EDITOR_URL);
    const remove = page.getByRole('button', { name: 'Usuń quiz' });
    await hydrated(remove);
    await remove.click();
    const dialog = page.getByRole('dialog', { name: 'Usunąć quiz?' });
    await dialog.getByRole('button', { name: 'Usuń quiz' }).click();
    await expect(page).toHaveURL(COURSE_URL);
  }
  return courseId;
}

export const lessonList = (page: Page, moduleTitle: string) =>
  page.getByRole('list', { name: `Lekcje modułu ${moduleTitle}` });

/** Adds a module through the "+ Moduł" dialog of the program. */
export async function addModule(page: Page, title: string): Promise<void> {
  const add = page.getByRole('button', { name: '+ Moduł' });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy moduł' });
  await dialog.getByRole('textbox', { name: 'Nazwa modułu' }).fill(title);
  await dialog.getByRole('button', { name: 'Dodaj moduł' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: title })).toBeVisible();
}

/**
 * Adds a lesson through a module's "+ Dodaj lekcję" dialog, which opens its editor; `edit` runs there (the editor's
 * dialog, hydrated) before it is closed again. Returns the lesson's id.
 */
export async function addLesson(
  page: Page,
  moduleTitle: string,
  title: string,
  kind: 'Wideo' | 'Tekst' | 'Audio',
  edit?: (editor: Locator) => Promise<void>,
): Promise<string> {
  const add = page.getByRole('button', { name: `Dodaj lekcję do modułu ${moduleTitle}` });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa lekcja' });
  await dialog.getByRole('textbox', { name: 'Tytuł lekcji' }).fill(title);
  await dialog.getByRole('radio', { name: kind }).click();
  await dialog.getByRole('button', { name: 'Dodaj lekcję' }).click();
  await expect(page).toHaveURL(LESSON_EDITOR_URL);
  const lessonId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  const close = page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' });
  await hydrated(page.getByRole('button', { name: 'Zapisz lekcję' }));
  if (edit) await edit(page.getByRole('dialog'));
  await close.click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(
    lessonList(page, moduleTitle).getByRole('link', { name: new RegExp(title) }),
  ).toBeVisible();
  return lessonId;
}

/** The lesson content editor's preview, the page builder's iframe. */
export const builderPreview = (page: Page) => page.frameLocator('#preview-frame');

/** The content editor's save state in its top bar (not the screen reader announcement of a save). */
export const contentSaveState = (page: Page) =>
  page
    .getByText(/^(Zapisano|Zapisywanie…|Zmiany zapisują się same)/)
    .and(page.locator(':not([data-oe-announcer])'));

/**
 * Gives a text lesson content, as a creator does before publishing its course (PLAN 2.3c): opens the lesson's content
 * editor, inserts a heading with `heading` as its text, waits for the autosave and goes back to the course's program.
 */
export async function writeLessonContent(
  page: Page,
  courseId: string,
  lessonId: string,
  heading: string,
): Promise<void> {
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}/content`);
  const insert = page.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek');
  await hydrated(insert);
  await insert.click();
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill(heading);
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveText(heading);
  await expect(contentSaveState(page)).toHaveText(/^Zapisano/);
  await page.goto(`/admin/courses/${courseId}`);
}

/** "Opublikuj" on the course's page. */
export async function publishCourse(page: Page): Promise<void> {
  const publishButton = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publishButton);
  await publishButton.click();
  await expect(
    page.getByRole('status').getByText('Kurs jest opublikowany.', { exact: true }).last(),
  ).toBeVisible();
}

export const addStudentDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Dodaj kursanta do kursu' });

/** Opens the course's "Kursanci" tab and adds a student through its dialog. */
export async function addStudent(
  page: Page,
  courseId: string,
  email: string,
  { welcome = false }: { welcome?: boolean } = {},
): Promise<void> {
  if (!new URL(page.url()).pathname.endsWith(`/admin/courses/${courseId}/students`)) {
    await page.goto(`/admin/courses/${courseId}/students`);
  }
  const open = page.getByRole('button', { name: '+ Dodaj kursanta' });
  await hydrated(open);
  await open.click();
  const dialog = addStudentDialog(page);
  await dialog.getByRole('textbox', { name: 'E-mail kursanta' }).fill(email);
  if (!welcome) await dialog.getByRole('checkbox', { name: 'Wyślij e-mail powitalny' }).click();
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: email })).toBeVisible();
}

/** A browser of its own for a student (or the creator in the student area), with its own client address. */
export async function newBrowser(
  browser: Browser,
  baseURL: string | undefined,
  options: Pick<BrowserContextOptions, 'viewport' | 'storageState'> = {},
): Promise<Page> {
  const context = await browser.newContext({
    locale: 'pl-PL',
    ...(baseURL ? { baseURL } : {}),
    ...options,
    extraHTTPHeaders: { 'x-forwarded-for': clientIp() },
  });
  return context.newPage();
}

/** Signs a student in on the platform's address with a link from the login page, and lands on their courses. */
export async function signInWithLink(
  learner: Page,
  request: APIRequestContext,
  area: string,
  email: string,
): Promise<void> {
  await learner.goto(`${area}/learn/login`);
  const send = learner.getByRole('button', { name: 'Wyślij link do logowania' });
  await hydrated(send);
  await learner.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await send.click();
  await expect(learner.getByRole('status').filter({ hasText: 'Wysłaliśmy link' })).toBeVisible();
  const login = await emailWithSubject(request, email, /^Twój link do logowania$/);
  await learner.goto(login.link);
  await expect(learner).toHaveURL(`${area}/learn`);
}

/** The calendar day `days` from today in the demo platform's time zone, as the student area writes it: "08.12". */
export function dayFromToday(days: number): string {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' })
    .format(new Date())
    .split('-')
    .map(Number);
  const date = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + days, 12));
  return new Intl.DateTimeFormat('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

// ---- Sales (PLAN 3) -----------------------------------------------------------------------------------------------

/** A published video course of this run, sold at `price` zł (mockup CourseSettings, "Cena"); returns its id. */
export async function courseForSale(
  page: Page,
  title: string,
  slug: string,
  price = '497',
): Promise<string> {
  const courseId = await newCourse(page, title, slug, 'video');
  await publishCourse(page);
  await page.goto(`/admin/courses/${courseId}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill(price);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  return courseId;
}

/** The calendar day of now in the platform's time zone, `YYYY-MM-DD` (the invoicing records' days). */
export function todayIn(timeZone = 'Europe/Warsaw'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
}

/** A file product with one PDF, at a price, on sale; returns its address. */
export async function fileProduct(page: Page, title: string, price: string): Promise<string> {
  const slug = `plik-${randomUUID().slice(0, 8)}`;
  const save = page.getByRole('button', { name: 'Zapisz produkt' });
  await page.goto('/admin/products/new?kind=file');
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'Adres', exact: true }).fill(slug);
  await create.click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}$/);
  await hydrated(save);
  await chooseFiles(page, page.getByRole('button', { name: 'wybierz z dysku' }), {
    name: `${slug}.pdf`,
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% ${slug}\ntrailer << >>\n%%EOF\n`),
  });
  await expect(
    page
      .getByRole('list', { name: 'Pliki produktu' })
      .getByRole('link', { name: new RegExp(`^${slug}\\.pdf · `) }),
  ).toBeVisible();
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill(price);
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  return slug;
}

/** Submits the login form and waits for the server's answer, so repeated attempts never overlap. */
export async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await page.getByLabel(/^Hasło/).fill(password);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/auth/sign-in/email')),
    page.getByRole('button', { name: 'Zaloguj się' }).click(),
  ]);
}

/** The auth API as a browser on `ip` would call it. */
export function authClient(request: APIRequestContext, baseURL: string, ip: string) {
  const headers = { origin: baseURL, 'x-forwarded-for': ip };
  return {
    post: (path: string, data: unknown) => request.post(`/api/auth${path}`, { data, headers }),
    get: (url: string) => request.get(url, { headers, maxRedirects: 0 }),
  };
}
