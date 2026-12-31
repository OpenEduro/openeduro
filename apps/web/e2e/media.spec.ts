import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { multipartPartCount } from '@openeduro/files/rules';
import { expect, test, type Page } from '@playwright/test';
import { BUNNY_LIBRARY } from './stubs/bunny-library';
import {
  addLesson,
  addModule,
  addStudent,
  alertBox,
  chooseFiles,
  dayFromToday,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
} from './support';

// PLAN item 2.2 on the demo platform: the "Kurs wideo" start (mockup NewCourse), a lesson's video, audio and files
// to download (mockup LessonEditor) and the video settings with a Bunny library (mockup SettingsVideo) against the
// Bunny stub, and Bunny's webhook. Videos go to the installation's storage (SeaweedFS). The settings test switches
// the provider and back, so the tests of this file run in order, and every test that uploads a video lives here
// (PLAN 2.3b: a student watching one to its end); the e2e database is reused between runs.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const FIXTURE = 'e2e/fixtures/lesson.mp4';
// Six seconds of VP9 without sound: Playwright's Chromium plays WebM, not H.264 (ADR 0029).
const PLAYABLE = 'e2e/fixtures/lesson.webm';
const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;
const LESSON_URL = /\/lessons\/[0-9a-f-]{36}$/;

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const lessonList = (page: Page, moduleTitle: string) =>
  page.getByRole('list', { name: `Lekcje modułu ${moduleTitle}` });

/** Creates a course from the "Kurs wideo" template; the page ends on its program. */
async function videoCourse(page: Page, title: string, slug: string): Promise<void> {
  await page.goto('/admin/courses/new');
  const create = page.getByRole('button', { name: 'Utwórz kurs' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa kursu' }).fill(title);
  await page.getByRole('textbox', { name: 'Adres kursu' }).fill(slug);
  await page.getByRole('radio', { name: /^Kurs wideo/ }).click();
  await create.click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(title);
}

/**
 * New videos go to the installation's storage. The settings test switches back to it at its end; this also repairs
 * a run that stopped before.
 */
async function useStorage(page: Page): Promise<void> {
  await page.goto('/admin/settings/video');
  const storage = page.getByRole('radio', { name: /^Własny magazyn \(MP4\)/ });
  await hydrated(storage);
  if (await storage.isChecked()) return;
  await storage.click();
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
}

/** Opens a lesson of the program in its editor and waits until the editor reacts. */
async function openLesson(page: Page, moduleTitle: string, lessonTitle: string): Promise<void> {
  await lessonList(page, moduleTitle)
    .getByRole('link', { name: new RegExp(lessonTitle) })
    .click();
  await expect(page).toHaveURL(LESSON_URL);
  await hydrated(page.getByRole('button', { name: 'Zapisz lekcję' }));
}

test('the "Kurs wideo" start: three modules of video lessons and a quiz', async ({ page }) => {
  await page.goto('/admin/courses/new');
  await expect(page.getByRole('radio', { name: /^Kurs wideo/ })).toHaveAccessibleName(
    /Kurs wideo\s*3 moduły, lekcje wideo/,
  );
  await videoCourse(page, `Kurs wideo ${run}`, `kurs-wideo-${run}`);
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
    'Wprowadzenie',
    'Główna część',
    'Podsumowanie',
  ]);
  await expect(lessonList(page, 'Główna część').getByRole('listitem')).toHaveText([
    /Lekcja 1.*Wideo/,
    /Lekcja 2.*Wideo/,
    /Lekcja 3.*Wideo/,
  ]);
  await expect(lessonList(page, 'Podsumowanie').getByRole('listitem').last()).toHaveText(
    /Sprawdź się.*Quiz/,
  );
});

test('a lesson video from storage: refused type, upload, player, replacing and reload', async ({
  page,
}) => {
  await useStorage(page);
  await videoCourse(page, `Wideo ${run}`, `wideo-${run}`);
  await openLesson(page, 'Wprowadzenie', 'Powitanie');
  const editor = page.getByRole('dialog');
  const video = editor.getByRole('region', { name: 'Wideo' });
  await expect(video).toContainText(
    'Odtwarzanie tylko dla kursantów z dostępem (podpisane, krótkotrwałe linki).',
  );
  await expect(video).toContainText('Przeciągnij plik wideo lub wybierz z dysku');
  await expect(video).toContainText('MP4, WebM · do 20 GB · wysyłka wznawialna');
  await expectAccessible(page, 'lesson without a video');

  // The storage plays only what browsers play: a QuickTime file is refused before it is sent.
  const pick = video.getByRole('button', { name: 'wybierz z dysku' });
  await chooseFiles(page, pick, {
    name: 'lekcja.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.from('not a video'),
  });
  await expect(video.getByRole('alert')).toHaveText(
    'lekcja.mov — nieobsługiwany format. Dozwolone: MP4, WebM · maks. 20 GB.',
  );

  // Uploaded in parts straight to storage; the browser reads the duration.
  await chooseFiles(page, pick, FIXTURE);
  await expect(video).toContainText('✓ Gotowe');
  await expect(video).toContainText('lesson.mp4');
  await expect(video).toContainText('Czas trwania: 0:02');
  await expect(video.getByRole('alert')).toHaveCount(0);
  const player = video.getByLabel('Podgląd wideo lesson.mp4');
  const source = await player.getAttribute('src');
  expect(source).toMatch(/^http/);
  const served = await page.request.get(source ?? '');
  expect(served.status()).toBe(200);
  expect(served.headers()['content-type']).toBe('video/mp4');
  await expect
    .poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThan(0);
  await expectAccessible(page, 'lesson with a ready video');

  // "Zamień plik" asks first, then takes the new file.
  await video.getByRole('button', { name: 'Zamień plik' }).click();
  const confirm = page.getByRole('dialog', { name: 'Zamienić plik wideo?' });
  await expect(confirm).toContainText(
    'Obecne wideo zostanie usunięte, gdy zacznie się wysyłanie nowego pliku.',
  );
  await chooseFiles(page, confirm.getByRole('button', { name: 'Wybierz nowy plik' }), {
    name: 'lekcja-druga.mp4',
    mimeType: 'video/mp4',
    buffer: await readFile(FIXTURE),
  });
  await expect(confirm).toHaveCount(0);
  await expect(video).toContainText('lekcja-druga.mp4');
  await expect(video).toContainText('✓ Gotowe');

  // The lesson keeps its video.
  await page.reload();
  await expect(video).toContainText('lekcja-druga.mp4');
  await expect(video).toContainText('Czas trwania: 0:02');
  await expect(video.getByLabel('Podgląd wideo lekcja-druga.mp4')).toHaveAttribute('src', /^http/);
});

test('a stored video: picked by keyboard, resumed after a failed part, and cancelled', async ({
  page,
}) => {
  await useStorage(page);
  await videoCourse(page, `Wznowienie ${run}`, `wznowienie-${run}`);
  await openLesson(page, 'Wprowadzenie', 'Powitanie');
  const editor = page.getByRole('dialog');
  const video = editor.getByRole('region', { name: 'Wideo' });
  const pick = video.getByRole('button', { name: 'wybierz z dysku' });
  // Two parts: storage takes the first, then refuses the second until it is let through.
  const size = 8 * 1024 * 1024 + 64 * 1024;
  expect(multipartPartCount(size)).toBe(2);
  const file = { name: 'dluga-lekcja.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(size, 7) };
  const sent = new Map<string, number>();
  page.on('request', (request) => {
    const part = new URL(request.url()).searchParams.get('partNumber');
    if (request.method() === 'PUT' && part) sent.set(part, (sent.get(part) ?? 0) + 1);
  });
  const secondPart = (url: URL) => url.searchParams.get('partNumber') === '2';
  await page.route(secondPart, (route) => route.fulfill({ status: 500 }));

  // Keyboard only: Tab reaches "wybierz z dysku", Enter opens the file chooser.
  await editor.getByRole('textbox', { name: 'Tytuł lekcji' }).focus();
  for (let step = 0; step < 10; step += 1) {
    if (await pick.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(pick).toBeFocused();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles(file);

  // A part that keeps failing stops the upload with a notice; the video waits to be resumed.
  await expect(video.getByRole('alert')).toHaveText(
    'Wysyłka została przerwana. Sprawdź połączenie i spróbuj ponownie.',
    { timeout: 20_000 },
  );
  await expect(video.getByRole('progressbar')).toHaveCount(0);
  await expect(video).toContainText('Wysyłka pliku dluga-lekcja.mp4 nie została dokończona.');
  expect(sent.get('1')).toBe(1);
  expect(sent.get('2')).toBe(3);
  await page.unroute(secondPart);

  // The same file picked again after a reload resumes: the first part is not sent again.
  await page.reload();
  await chooseFiles(page, pick, file);
  await expect(video).toContainText('✓ Gotowe');
  expect(sent.get('1')).toBe(1);
  expect(sent.get('2')).toBe(4);

  // "Anuluj wysyłanie" stops a new upload (storage never answers it) and removes its video.
  const firstPart = (url: URL) => url.searchParams.get('partNumber') === '1';
  await page.route(firstPart, () => undefined);
  await video.getByRole('button', { name: 'Zamień plik' }).click();
  await chooseFiles(
    page,
    page.getByRole('dialog', { name: 'Zamienić plik wideo?' }).getByRole('button', {
      name: 'Wybierz nowy plik',
    }),
    { ...file, name: 'anulowana.mp4' },
  );
  const cancel = video.getByRole('button', { name: 'Anuluj wysyłanie' });
  await expect(cancel).toBeVisible();
  // While a file is on its way the lesson keeps its kind, so its section stays open.
  await expect(editor.getByRole('radio', { name: /^Tekst/ })).toBeDisabled();
  await expect(
    video.getByRole('status').filter({ hasText: 'Wysyłanie pliku anulowana.mp4…' }),
  ).toHaveCount(1);
  await cancel.click();
  await expect(
    video.getByRole('status').filter({ hasText: 'Anulowano wysyłanie pliku anulowana.mp4.' }),
  ).toHaveCount(1);
  await expect(video).toContainText('Przeciągnij plik wideo lub wybierz z dysku');
  await expect(video).not.toContainText('nie została dokończona');
  await expect(video.getByRole('alert')).toHaveCount(0);
  await expect(video.getByRole('heading', { name: 'Wideo' })).toBeFocused();
  await expect(editor.getByRole('radio', { name: /^Tekst/ })).toBeEnabled();
  await expectAccessible(page, 'lesson video after a cancelled upload');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('files to download and the audio of a lesson', async ({ page }) => {
  await videoCourse(page, `Materiały ${run}`, `materialy-${run}`);
  await openLesson(page, 'Główna część', 'Lekcja 1');
  const editor = page.getByRole('dialog');
  const files = editor.getByRole('region', { name: 'Materiały do pobrania' });
  await expect(files).toContainText(
    'PDF, DOCX, XLSX, PPTX, ZIP, MP3 · maks. 100 MB · do 20 plików',
  );

  // Several at once: a Keynote file is refused in its row, the PDF is uploaded.
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n');
  await chooseFiles(page, files.getByRole('button', { name: '+ Dodaj plik' }), [
    { name: 'prezentacja.key', mimeType: 'application/octet-stream', buffer: Buffer.from('key') },
    { name: 'karta-pracy.pdf', mimeType: 'application/pdf', buffer: pdf },
  ]);
  await expect(files.getByRole('alert')).toContainText(
    'prezentacja.key — nieobsługiwany format. Dozwolone: PDF, DOCX, XLSX, PPTX, ZIP, MP3 · maks. 100 MB.',
  );
  const download = files.getByRole('link', { name: `karta-pracy.pdf · ${pdf.length} B` });
  await expect(download).toBeVisible();
  const served = await page.request.get((await download.getAttribute('href')) ?? '');
  expect(served.status()).toBe(200);
  expect(served.headers()['content-disposition']).toMatch(
    /^attachment; filename="karta-pracy\.pdf"/,
  );
  expect(await served.body()).toEqual(pdf);
  await expectAccessible(page, 'lesson files');

  await files.getByRole('button', { name: 'Usuń komunikat o pliku prezentacja.key' }).click();
  await expect(files.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(download).toBeVisible();
  await files.getByRole('button', { name: 'Usuń plik karta-pracy.pdf' }).click();
  await expect(download).toHaveCount(0);

  // An audio lesson takes an MP3 and plays it.
  await editor.getByRole('radio', { name: /^Audio/ }).click();
  const audio = editor.getByRole('region', { name: 'Audio' });
  await expect(audio).toContainText('MP3 · do 500 MB');
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(997)]);
  await chooseFiles(page, audio.getByRole('button', { name: 'wybierz z dysku' }), {
    name: 'nagranie.mp3',
    mimeType: 'audio/mpeg',
    buffer: mp3,
  });
  await expect(audio).toContainText('nagranie.mp3 · 1000 B');
  await expect(audio.getByLabel('Odsłuchaj nagranie.mp3')).toHaveAttribute('src', /^http/);
  await expectAccessible(page, 'lesson audio');
  await audio.getByRole('button', { name: 'Usuń' }).click();
  await expect(audio).toContainText('Przeciągnij nagranie lub wybierz z dysku');
});

test('a student watches a lesson video from storage to its end: progress, resume and completion (PLAN 2.3b)', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  // The creator's upload, the student's sign-in and the video played twice.
  test.slow();
  await useStorage(page);
  const title = `Oglądanie ${run}`;
  const slug = `ogladanie-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Start');
  await addLesson(page, 'Start', 'Film powitalny', 'Wideo', async (editor) => {
    const video = editor.getByRole('region', { name: 'Wideo' });
    await chooseFiles(page, video.getByRole('button', { name: 'wybierz z dysku' }), PLAYABLE);
    await expect(video).toContainText('✓ Gotowe');
    await expect(video).toContainText('Czas trwania: 0:06');
    await expect(editor.getByRole('combobox', { name: 'Kiedy ukończona' })).toHaveValue('watch');
  });
  await publishCourse(page);
  const student = newStudent(run, 'widz');
  await addStudent(page, courseId, student.email, { welcome: true });

  // The student signs in from the welcome email and opens the course from its card.
  const area = demoStudentArea(baseURL);
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${title}$`),
  );
  const learner = await newBrowser(browser, baseURL);
  await learner.goto(welcome.link);
  await expect(learner).toHaveURL(`${area}/learn`);
  const card = learner.getByRole('main').getByRole('listitem').filter({ hasText: title });
  await expect(card).toContainText('0% · następna: „Film powitalny”');
  await card.getByRole('link', { name: title }).click();
  await expect(learner.getByText('0% ukończone · 0 z 1 lekcji')).toBeVisible();
  await expect(
    learner.getByRole('region', { name: 'Moduł 1 · Start' }).getByRole('link'),
  ).toHaveText(/Film powitalny\s*Wideo · 0:06/);
  await learner.getByRole('link', { name: 'Zacznij' }).click();
  await expect(learner.getByRole('heading', { level: 1 })).toHaveText('Film powitalny');
  await expect(learner.getByText('Obejrzano 0%')).toBeVisible();
  await expect(learner.getByRole('button', { name: 'Oznacz jako ukończoną' })).toHaveCount(0);
  const player = learner.getByLabel('Wideo lekcji Film powitalny');
  await expect
    .poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState))
    .toBeGreaterThan(0);
  await hydrated(player);
  await expectAccessible(learner, 'video lesson');

  // Two seconds, then the student leaves the page mid-video: its last report goes out as a beacon.
  const lessonUrl = learner.url();
  const courseUrl = `${area}/learn/courses/${slug}`;
  await player.evaluate((element: HTMLVideoElement, leaveTo: string) => {
    element.muted = true;
    element.addEventListener('timeupdate', function leave() {
      if (element.currentTime < 2) return;
      element.removeEventListener('timeupdate', leave);
      window.location.assign(leaveTo);
    });
    return element.play();
  }, courseUrl);
  await expect(learner).toHaveURL(courseUrl);
  const lessonRow = learner.getByRole('region', { name: 'Moduł 1 · Start' }).getByRole('link');
  // The video plays on until the page is left, longer on a busy machine: two to four seconds reach the beacon.
  await expect(async () => {
    await learner.reload();
    await expect(lessonRow).toHaveText(/Film powitalny\s*Wideo · 0:0[2-4] z 0:06/, {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
  await expect(lessonRow.getByRole('img', { name: 'w trakcie' })).toBeVisible();

  // Back in the lesson, the player resumes where it was left, with the seconds counted.
  await learner.goto(lessonUrl);
  await expect(learner.getByRole('status').filter({ hasText: 'Obejrzano' })).toHaveText(
    /^Obejrzano (33|50|67)%$/,
  );
  await expect
    .poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThanOrEqual(1.5);

  // The rest at double speed, to its end: watched, so completed.
  await hydrated(player);
  await player.evaluate((element: HTMLVideoElement) => {
    element.muted = true;
    element.playbackRate = 2;
    return element.play();
  });
  await expect
    .poll(() => player.evaluate((element: HTMLVideoElement) => element.ended), { timeout: 15_000 })
    .toBe(true);
  // Its last report may wait for the server's five seconds between saved reports.
  const watchedStatus = learner.getByRole('status').filter({ hasText: 'Obejrzano' });
  await expect(watchedStatus).toHaveText(/✓ Ukończona\s*Obejrzano 100%/, { timeout: 15_000 });

  const today = dayFromToday(0);
  await learner.getByRole('link', { name: 'Cały program →' }).click();
  await expect(learner.getByText('100% ukończone · 1 z 1 lekcji')).toBeVisible();
  await expect(learner.getByText(`✓ Ukończony ${today}`)).toBeVisible();
  await expect(learner.getByRole('img', { name: 'ukończona' })).toBeVisible();
  await learner.getByRole('link', { name: 'Wróć: Moje kursy' }).click();
  await expect(card).toContainText(`✓ Ukończony ${today}`);
  await expect(card).toContainText('Zobacz kurs');
  await expect(card.getByRole('progressbar', { name: 'Postęp: 100%' })).toBeVisible();
  await learner.context().close();

  // The creator sees the student completed the course, and the storage's watch time this month.
  await page.goto(`/admin/courses/${courseId}/students`);
  const row = page.getByRole('row').filter({ hasText: student.email });
  await expect(row.getByRole('cell')).toContainText(['100%', 'Ukończył']);
  await page.goto('/admin/settings/video');
  await expect(page.getByRole('radio', { name: /^Własny magazyn \(MP4\)/ })).toBeChecked();
  await expect(page.getByText(/^Godziny oglądania: [\d,]+ w /)).toBeVisible();
});

test('video settings: a Bunny library checked with Bunny, its webhook, and back to storage', async ({
  page,
}) => {
  await page.goto('/admin/settings/video');
  await expect(page).toHaveTitle('Wideo · OpenEduro');
  await expect(
    page
      .getByRole('navigation', { name: 'Sekcje ustawień' })
      .getByRole('link', { name: 'Wideo', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await expect(page.getByRole('radio')).toHaveText([
    'Własny magazyn (MP4)pliki z magazynu tej instalacji, bez dopasowania jakości',
    'Własne konto Bunnypłacisz Bunny bezpośrednio',
  ]);
  await expect(page.getByText('Zmiana operatora nie przenosi istniejących filmów')).toBeVisible();
  await page.getByRole('radio', { name: /^Własne konto Bunny/ }).click();

  // The mockup's rules, inline under each field; the first one takes the focus.
  const library = page.getByRole('textbox', { name: 'ID biblioteki' });
  const host = page.getByRole('textbox', { name: 'Host CDN' });
  const apiKey = page.getByLabel('Klucz API biblioteki');
  const readOnlyKey = page.getByLabel('Klucz API tylko do odczytu');
  const tokenKey = page.getByLabel('Klucz uwierzytelniania tokenem');
  await library.fill('12');
  await host.fill('cdn.example.com');
  await apiKey.fill('short');
  await save.click();
  await expect(library).toBeFocused();
  await expect(library).toHaveAccessibleDescription('ID biblioteki to liczba (3–10 cyfr).');
  await expect(host).toHaveAccessibleDescription('Format: vz-xxxx.b-cdn.net');
  await expect(apiKey).toHaveAccessibleDescription('Minimum 30 znaków.');

  // Bunny refuses a key it does not know.
  const readOnly = 'e2e-read-only-key-for-webhooks-0123456789';
  await library.fill(BUNNY_LIBRARY.libraryId);
  await host.fill(BUNNY_LIBRARY.cdnHost);
  await apiKey.fill('e2e-a-key-that-bunny-does-not-know-012345');
  await readOnlyKey.fill(readOnly);
  await tokenKey.fill('e2e-token-authentication-key-0123456789');
  await save.click();
  await expect(alertBox(page)).toHaveText('Bunny odrzucił ID biblioteki lub klucz API.');

  // The right key is saved and never shown again; the webhook address is there to paste into Bunny.
  await apiKey.fill(BUNNY_LIBRARY.apiKey);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await expect(alertBox(page)).toHaveCount(0);
  for (const key of [apiKey, readOnlyKey, tokenKey]) await expect(key).toHaveValue('');
  await page.reload();
  await expect(page.getByRole('radio', { name: /^Własne konto Bunny/ })).toBeChecked();
  await expect(library).toHaveValue(BUNNY_LIBRARY.libraryId);
  await expect(apiKey).toHaveValue('');
  await expect(apiKey).toHaveAccessibleDescription(/Klucz jest zapisany — zostaw puste/);
  await expect(page.getByText(/^Godziny oglądania: 0 w /)).toBeVisible();
  const webhook = page.getByRole('textbox', { name: 'Adres webhooka' });
  await expect(webhook).toHaveValue(/\/api\/webhooks\/video\/bunny\/[0-9a-f-]{36}$/);
  await expectAccessible(page, 'video settings with Bunny');

  // Bunny's webhook: only a body signed with the library's read-only key is taken.
  const path = new URL(await webhook.inputValue()).pathname;
  const body = JSON.stringify({ VideoLibraryId: 123456, VideoGuid: randomUUID(), Status: 3 });
  const signed = (key: string) => ({
    'content-type': 'application/json',
    'x-bunnystream-signature-version': 'v1',
    'x-bunnystream-signature-algorithm': 'hmac-sha256',
    'x-bunnystream-signature': createHmac('sha256', key).update(body).digest('hex'),
  });
  const post = (url: string, key: string) =>
    page.request.post(url, { data: body, headers: signed(key) });
  expect((await post(path, 'not-the-read-only-key')).status()).toBe(401);
  expect((await post(path, readOnly)).status()).toBe(200);
  expect((await post('/api/webhooks/video/bunny/not-a-platform', readOnly)).status()).toBe(404);

  // Back to the installation's storage: the library stays saved for earlier videos.
  await hydrated(save);
  await page.getByRole('radio', { name: /^Własny magazyn \(MP4\)/ }).click();
  await expect(library).toHaveCount(0);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('radio', { name: /^Własny magazyn \(MP4\)/ })).toBeChecked();
  await expectAccessible(page, 'video settings');
});

test('the data export lists files and videos', async ({ page }) => {
  await page.goto('/admin/settings/data');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz dane (JSON)' }).click();
  const exported = JSON.parse(await readFile((await (await downloading).path()) ?? '', 'utf8')) as {
    platform: { files: { name: string }[]; videos: { name: string; status: string }[] };
  };
  expect(exported.platform.videos).toContainEqual(
    expect.objectContaining({ name: 'lekcja-druga.mp4', status: 'ready' }),
  );
  expect(exported.platform.files.map((file) => file.name)).toContain('lekcja-druga.mp4');
});
