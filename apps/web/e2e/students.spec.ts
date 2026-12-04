import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  alertBox,
  clientIp,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  signInAsAnna,
  TOMASZ,
} from './support';

// PLAN item 2.3a on the demo platform (ADR 0028): the creator adds students to a course (mockup CourseStudents) and
// sets its access (mockup CourseSettings, "Dostęp"); students sign in on the platform's own address
// (akademia-anny.localhost, mockup StudentLogin) with an emailed link (EmailWelcome, EmailLoginLink) or a password and
// see their courses (StudentHome). The e2e database is reused between runs, so every course and student is this
// run's own. The closed student area of a platform waiting for its deletion is in e2e/fresh-install.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;
const MAGIC_LINK = /\/api\/auth\/magic-link\/verify\?/;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
/** A message of the snackbar; several can be shown at once. */
const snackbar = (page: Page, text: string) =>
  page.getByRole('status').getByText(text, { exact: true }).last();
const studentRow = (page: Page, email: string) => page.getByRole('row').filter({ hasText: email });

/** A new address for this run; a student's name starts as the part before the @. */
function newStudent(name: string): { email: string; name: string } {
  const local = `${name}-${run}-${randomUUID().slice(0, 4)}`;
  return { email: `${local}@example.com`, name: local };
}

/** Creates a course through the NewCourse screen ("Kurs wideo": 3 modules, 6 lessons) and returns its id. */
async function newCourse(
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
  return new URL(page.url()).pathname.split('/').at(-1) ?? '';
}

async function publish(page: Page): Promise<void> {
  const publishButton = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publishButton);
  await publishButton.click();
  await expect(snackbar(page, 'Kurs jest opublikowany.')).toBeVisible();
}

const addDialog = (page: Page) => page.getByRole('dialog', { name: 'Dodaj kursanta do kursu' });

async function openAddDialog(page: Page): Promise<void> {
  const open = page.getByRole('button', { name: '+ Dodaj kursanta' });
  await hydrated(open);
  await open.click();
  await expect(addDialog(page)).toBeVisible();
}

/** Adds a student through the dialog of the course's "Kursanci" tab; the page must show that tab. */
async function addStudent(
  page: Page,
  email: string,
  { welcome = false, until }: { welcome?: boolean; until?: string } = {},
): Promise<void> {
  await openAddDialog(page);
  const dialog = addDialog(page);
  await dialog.getByRole('textbox', { name: 'E-mail kursanta' }).fill(email);
  if (until) {
    await dialog.getByRole('combobox', { name: 'Dostęp' }).selectOption('Do wybranej daty');
    await dialog.getByLabel('Dostęp do').fill(until);
  }
  if (!welcome) await dialog.getByRole('checkbox', { name: 'Wyślij e-mail powitalny' }).click();
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    snackbar(page, welcome ? 'Dodano kursanta. Wysłaliśmy e-mail powitalny.' : 'Dodano kursanta.'),
  ).toBeVisible();
  await expect(studentRow(page, email)).toBeVisible();
}

/** A browser of its own for the student, with its own client address for the sign-in rate limits. */
async function studentBrowser(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const context = await browser.newContext({
    locale: 'pl-PL',
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: { 'x-forwarded-for': clientIp() },
  });
  return context.newPage();
}

/** Signs in on the student area's login page with a password. */
async function signInWithPassword(page: Page, email: string, password: string): Promise<void> {
  const submit = page.getByRole('button', { name: 'Wyślij link do logowania' });
  await hydrated(submit);
  await page.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await page.getByRole('radio', { name: /^Hasło/ }).click();
  await page.getByLabel(/^Hasło/).fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
}

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('the creator adds a student with the welcome email, whose link signs them in on the platform', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z kursantami ${run}`;
  const courseId = await newCourse(page, title, `kursanci-${run}`, 'video');
  await publish(page);
  const tabs = page.getByRole('navigation', { name: 'Sekcje kursu' });
  await expect(tabs.getByRole('link')).toHaveText(['Program', 'Kursanci', 'Ustawienia']);
  await tabs.getByRole('link', { name: 'Kursanci' }).click();

  await expect(page).toHaveURL(new RegExp(`/admin/courses/${courseId}/students$`));
  await expect(page).toHaveTitle(`Kursanci · ${title} · OpenEduro`);
  await expect(tabs.getByRole('link', { name: 'Kursanci' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(
    page.getByRole('heading', { level: 2, name: 'Ten kurs nie ma jeszcze kursantów' }),
  ).toBeVisible();
  await expectAccessible(page, 'course students, empty');

  // The dialog's errors appear under their fields, and only after "Dodaj". Opened from the empty state.
  const addFromEmpty = page.getByRole('button', { name: 'Dodaj kursanta', exact: true });
  await hydrated(addFromEmpty);
  await addFromEmpty.click();
  const dialog = addDialog(page);
  const email = dialog.getByRole('textbox', { name: 'E-mail kursanta' });
  await expect(email).toHaveAccessibleDescription('Jeśli konto nie istnieje, wyślemy zaproszenie.');
  await expect(dialog.getByRole('checkbox', { name: 'Wyślij e-mail powitalny' })).toBeChecked();
  await expect(dialog).toContainText('Dodanie ręczne nie tworzy zamówienia ani faktury.');
  const add = dialog.getByRole('button', { name: 'Dodaj', exact: true });
  await add.click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription('To pole jest wymagane.');
  await email.fill('kursant@');
  await expect(email).toHaveAccessibleDescription(
    'Wpisz poprawny adres e-mail, np. anna@domena.pl.',
  );
  const access = dialog.getByRole('combobox', { name: 'Dostęp' });
  await access.selectOption('Do wybranej daty');
  const until = dialog.getByLabel('Dostęp do');
  await expect(until).toHaveAccessibleDescription('Wybierz datę końca dostępu.');
  await until.fill('2020-01-01');
  await expect(until).toHaveAccessibleDescription('Data musi być w przyszłości.');
  await expectAccessible(page, 'add student dialog with errors');
  await access.selectOption('Bez limitu czasu');
  await expect(until).toHaveCount(0);

  const student = newStudent('kursant');
  await email.fill(student.email);
  await add.click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, 'Dodano kursanta. Wysłaliśmy e-mail powitalny.')).toBeVisible();
  // The empty state's button is gone with the empty state: the header's takes the focus.
  const addFromHeader = page.getByRole('button', { name: '+ Dodaj kursanta' });
  await expect(addFromHeader).toBeFocused();
  const row = studentRow(page, student.email);
  await expect(row.getByRole('rowheader')).toHaveText(student.name);
  await expect(row.getByRole('cell')).toHaveText([
    student.email,
    '0%',
    'Nie rozpoczął',
    'bez limitu',
    /brak/,
  ]);
  await expect(page.getByRole('button', { name: 'Wszyscy (1)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('navigation', { name: 'Paginacja' })).toContainText('1–1 z 1');
  await expectAccessible(page, 'course students');

  // The same person cannot be added twice.
  await openAddDialog(page);
  await addDialog(page).getByRole('textbox', { name: 'E-mail kursanta' }).fill(student.email);
  await addDialog(page).getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(
    addDialog(page).getByRole('textbox', { name: 'E-mail kursanta' }),
  ).toHaveAccessibleDescription('Ta osoba ma już dostęp do kursu.');
  await addDialog(page).getByRole('button', { name: 'Anuluj' }).click();
  await expect(addDialog(page)).toHaveCount(0);
  await expect(addFromHeader).toBeFocused();

  // The welcome email, sent by the worker in the platform's name, signs the student in on its address.
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${title}$`),
  );
  expect(welcome.text).toContain('Akademia Anny');
  expect(welcome.link).toMatch(MAGIC_LINK);
  const area = demoStudentArea(baseURL);
  expect(welcome.link.startsWith(`${area}/`)).toBe(true);
  const learner = await studentBrowser(browser, baseURL);
  await learner.goto(welcome.link);
  await expect(learner).toHaveURL(`${area}/learn`);
  await expect(heading(learner)).toHaveText(`Dzień dobry, ${student.name}`);
  await expect(learner).toHaveTitle('Moje kursy · Akademia Anny');
  await expect(learner.getByRole('banner')).toContainText('Akademia Anny');
  const card = learner.getByRole('listitem').filter({ hasText: title });
  await expect(card).toContainText('3 moduły · 6 lekcji');
  await expect(card.getByRole('link')).toHaveCount(0);
  await expectAccessible(learner, 'student home');

  // The student area is private: no search engine indexes it.
  await expect(learner.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const response = await learner.goto(`${area}/learn`);
  expect(response?.headers()['x-robots-tag']).toContain('noindex');
  await learner.context().close();
});

test('a student signs in with a link from the login page, a used link is refused, and a new password works', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const courseId = await newCourse(page, `Szkic dla kursanta ${run}`, `szkic-kursanta-${run}`);
  await page.goto(`/admin/courses/${courseId}/students`);
  const student = newStudent('link');
  await addStudent(page, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await studentBrowser(browser, baseURL);
  const loginResponse = await learner.goto(`${area}/learn`);
  expect(loginResponse?.headers()['x-robots-tag']).toContain('noindex');
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await expect(learner).toHaveTitle('Zaloguj się · Akademia Anny');
  await expect(heading(learner)).toHaveText('Zaloguj się');
  await expect(learner.getByText('Do swoich kursów w Akademia Anny')).toBeVisible();
  await expect(learner.getByRole('link', { name: 'Zobacz kursy' })).toHaveCount(0);
  const send = learner.getByRole('button', { name: 'Wyślij link do logowania' });
  await hydrated(send);
  await expect(learner.getByRole('radio', { name: /^Link na e-mail/ })).toBeChecked();
  await expect(learner.getByLabel(/^Hasło/)).toHaveCount(0);
  await expectAccessible(learner, 'student login');

  const email = learner.getByRole('textbox', { name: 'E-mail' });
  await send.click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription('To pole jest wymagane.');
  await email.fill(student.email);
  await send.click();
  const sent = learner.getByRole('status').filter({ hasText: 'Wysłaliśmy link' });
  await expect(sent).toHaveText(
    `Wysłaliśmy link do logowania na ${student.email}. Link działa 15 minut.`,
  );
  await expect(sent).toBeFocused();

  const login = await emailWithSubject(request, student.email, /^Twój link do logowania$/);
  expect(login.text).toContain('Akademia Anny');
  await learner.goto(login.link);
  await expect(learner).toHaveURL(`${area}/learn`);
  await expect(heading(learner)).toHaveText(`Dzień dobry, ${student.name}`);
  // The course is a draft: nothing to show yet.
  await expect(
    learner.getByRole('heading', { level: 3, name: 'Nie masz jeszcze kursów' }),
  ).toBeVisible();
  await expect(learner.getByText('Gdy autor doda Cię do kursu, pojawi się tutaj.')).toBeVisible();

  // "Wyloguj" in the account menu; the link works once.
  const account = learner.getByRole('button', { name: `Moje konto: ${student.name}` });
  await hydrated(account);
  await account.click();
  await expect(account).toHaveAttribute('aria-expanded', 'true');
  await learner.getByRole('button', { name: 'Wyloguj' }).click();
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await learner.goto(login.link);
  await expect(learner).toHaveURL(`${area}/learn/login?error=INVALID_TOKEN`);
  await expect(alertBox(learner)).toHaveText('Link wygasł albo został już użyty. Wyślij nowy.');

  // A password through the platform's own reset screens; the link's message goes with the other way of signing in.
  await hydrated(send);
  await learner.getByRole('radio', { name: /^Hasło/ }).click();
  await expect(alertBox(learner)).toHaveCount(0);
  await learner.getByRole('link', { name: 'Nie pamiętasz hasła?' }).click();
  await expect(learner).toHaveURL(`${area}/learn/forgot-password`);
  await expect(learner).toHaveTitle('Nie pamiętasz hasła? · Akademia Anny');
  await learner.getByRole('textbox', { name: 'E-mail konta' }).fill(student.email);
  await learner.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(learner.getByRole('status')).toHaveText(
    'Jeśli konto z tym adresem istnieje, wysłaliśmy link do ustawienia nowego hasła. Link jest ważny 60 minut.',
  );
  const reset = await emailWithSubject(request, student.email, /^Ustaw nowe hasło$/);
  expect(reset.text).toContain('na platformie Akademia Anny');
  expect(reset.link.startsWith(`${area}/api/auth/reset-password/`)).toBe(true);
  await learner.goto(reset.link);
  await expect(learner).toHaveURL(new RegExp(`^${area}/learn/new-password\\?token=`));
  const password = `Nowe haslo ${run} 7`;
  await learner.getByLabel(/^Nowe hasło/).fill(password);
  await learner.getByLabel(/^Powtórz nowe hasło/).fill(password);
  await learner.getByRole('button', { name: 'Ustaw hasło' }).click();
  await expect(learner.getByRole('status')).toContainText('Hasło zmienione.');
  await learner.getByRole('link', { name: 'Zaloguj się' }).click();
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await signInWithPassword(learner, student.email, password);
  await expect(learner).toHaveURL(`${area}/learn`);
  await expect(heading(learner)).toHaveText(`Dzień dobry, ${student.name}`);
  await learner.context().close();
});

test('the seeded student signs in with a password; a wrong one is refused', async ({
  browser,
  baseURL,
}) => {
  const area = demoStudentArea(baseURL);
  const learner = await studentBrowser(browser, baseURL);
  await learner.goto(`${area}/learn/login`);
  await signInWithPassword(learner, TOMASZ.email, 'Zle haslo 123');
  await expect(alertBox(learner)).toHaveText(
    'Nieprawidłowy e-mail lub hasło. Po 5 nieudanych próbach logowanie zostanie wstrzymane na 15 minut.',
  );
  await expect(learner.getByLabel(/^Hasło/)).toBeVisible();
  await expectAccessible(learner, 'student login with password');
  await learner.getByLabel(/^Hasło/).fill(TOMASZ.password);
  await learner.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(learner).toHaveURL(`${area}/learn`);
  await expect(heading(learner)).toHaveText('Dzień dobry, Tomasz');
  await learner.context().close();
});

test('a student who opens the panel is sent to the student area; the creator keeps the panel', async ({
  page,
  browser,
  baseURL,
}) => {
  // Tomasz signs in on the panel's login page of the app's own address.
  const learner = await studentBrowser(browser, baseURL);
  await learner.goto('/login');
  const submit = learner.getByRole('button', { name: 'Zaloguj się' });
  await hydrated(submit);
  await learner.getByRole('textbox', { name: 'E-mail' }).fill(TOMASZ.email);
  await learner.getByLabel('Hasło').fill(TOMASZ.password);
  await submit.click();
  // The panel sends him to his platform's address, where his session from the app's address does not reach.
  const area = demoStudentArea(baseURL);
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await learner.goto('/admin/courses');
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await learner.context().close();

  await page.goto('/admin');
  await expect(heading(page)).toHaveText('Dzień dobry, Anna');
});

test('the student list: search, no results, a status chip and the CSV export', async ({ page }) => {
  const courseId = await newCourse(page, `Lista kursantów ${run}`, `lista-kursantow-${run}`);
  await page.goto(`/admin/courses/${courseId}/students`);
  const ala = newStudent('ala');
  const ola = newStudent('ola');
  await addStudent(page, ala.email);
  await addStudent(page, ola.email, { until: '2099-12-31' });
  await expect(studentRow(page, ola.email)).toContainText('do 31.12.2099');
  await expect(page.getByRole('button', { name: 'Wszyscy (2)' })).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Szukaj kursanta…' });
  await search.fill(ala.name);
  await expect(page).toHaveURL(/\?q=ala-/);
  await expect(page.getByRole('row').filter({ hasText: '@example.com' })).toHaveCount(1);
  await expect(studentRow(page, ala.email)).toBeVisible();
  await search.fill(`nikt-${run}`);
  // Shown in the list and read out by its status line.
  await expect(page.locator('strong', { hasText: `Brak wyników dla „nikt-${run}”` })).toBeVisible();
  await expectAccessible(page, 'student list, no results');
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(search).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: '@example.com' })).toHaveCount(2);

  await page.getByRole('button', { name: 'Ukończyli' }).click();
  await expect(page).toHaveURL(/\?status=completed$/);
  await expect(page.getByRole('button', { name: 'Ukończyli' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.locator('strong', { hasText: 'Nikt w tym kursie nie ma tego statusu.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Pokaż wszystkich' }).click();
  await expect(page.getByRole('row').filter({ hasText: '@example.com' })).toHaveCount(2);

  const downloading = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Eksport CSV' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^students-lista-kursantow-${run}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  const csv = await readFile((await download.path()) ?? '', 'utf8');
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n');
  expect(lines[0]).toBe('Imię i nazwisko,E-mail,Status,Postęp (%),Dostęp do,Dodano');
  expect(lines).toHaveLength(3);
  expect(lines).toContainEqual(
    expect.stringMatching(
      new RegExp(`^${ala.name},${ala.email},Nie rozpoczął,0,bez limitu,\\d{4}-\\d{2}-\\d{2}$`),
    ),
  );
  expect(lines).toContainEqual(
    expect.stringMatching(new RegExp(`^${ola.name},${ola.email},Nie rozpoczął,0,2099-12-31,`)),
  );

  // The platform's data export lists the enrolments with the students' names and emails.
  await page.goto('/admin/settings/data');
  const exporting = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz dane (JSON)' }).click();
  const exported = JSON.parse(await readFile((await (await exporting).path()) ?? '', 'utf8')) as {
    platform: { enrolments: unknown[] };
  };
  expect(exported.platform.enrolments).toContainEqual(
    expect.objectContaining({
      courseId,
      name: ola.name,
      email: ola.email,
      status: 'not-started',
      source: 'manual',
      // The end of 31 December in the platform's time zone (Europe/Warsaw, winter time).
      accessUntil: '2099-12-31T22:59:59.999Z',
    }),
  );
});

test('course access settings: days, a prerequisite without cycles and a seat limit', async ({
  page,
}) => {
  const firstId = await newCourse(page, `Pierwszy kurs ${run}`, `pierwszy-${run}`);
  const secondTitle = `Drugi kurs ${run}`;
  const secondId = await newCourse(page, secondTitle, `drugi-${run}`);
  await page.goto(`/admin/courses/${secondId}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await expect(page.getByRole('radio', { name: /^Bez limitu czasu/ })).toBeChecked();

  await page.getByRole('radio', { name: /^Przez X dni/ }).click();
  const days = page.getByRole('textbox', { name: 'Liczba dni dostępu' });
  await expect(days).toHaveAccessibleDescription('1–3650.');
  await save.click();
  await expect(days).toBeFocused();
  await expect(days).toHaveAccessibleDescription('To pole jest wymagane.');
  await days.fill('rok');
  await expect(days).toHaveAccessibleDescription('Wpisz liczbę.');
  await days.fill('0');
  await expect(days).toHaveAccessibleDescription('Najmniejsza wartość to 1 dzień.');
  await days.fill('3651');
  await expect(days).toHaveAccessibleDescription('Największa wartość to 3650 dni.');
  await days.fill('30');
  const capacity = page.getByRole('textbox', { name: 'Limit miejsc (opcjonalnie)' });
  await expect(capacity).toHaveAccessibleDescription('Puste = bez limitu.');
  await capacity.fill('0');
  await expect(capacity).toHaveAccessibleDescription('Najmniejsza wartość to 1.');
  await capacity.fill('1');
  const prerequisite = page.getByRole('combobox', { name: 'Wymagany wcześniejszy kurs' });
  await expect(prerequisite).toHaveValue('');
  await prerequisite.selectOption({ label: `Pierwszy kurs ${run}` });
  await expectAccessible(page, 'course access settings');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('radio', { name: /^Przez X dni/ })).toBeChecked();
  await expect(days).toHaveValue('30');
  await expect(capacity).toHaveValue('1');
  await expect(prerequisite).toHaveValue(firstId);

  // The first course cannot require the second one now: the requirements would go round in a circle.
  await page.goto(`/admin/courses/${firstId}/settings`);
  await hydrated(save);
  const firstPrerequisite = page.getByRole('combobox', { name: 'Wymagany wcześniejszy kurs' });
  await firstPrerequisite.selectOption({ label: secondTitle });
  await save.click();
  await expect(firstPrerequisite).toHaveAccessibleDescription(
    'Ten kurs nie może być wymagany — powstałaby pętla wymagań.',
  );
  await expect(firstPrerequisite).toBeFocused();

  // One seat: the second student is refused.
  await page.goto(`/admin/courses/${secondId}/students`);
  await addStudent(page, newStudent('miejsce').email);
  await openAddDialog(page);
  await addDialog(page)
    .getByRole('textbox', { name: 'E-mail kursanta' })
    .fill(newStudent('brak').email);
  await addDialog(page).getByRole('checkbox', { name: 'Wyślij e-mail powitalny' }).click();
  await addDialog(page).getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(alertBox(page)).toHaveText('Kurs nie ma już wolnych miejsc.');
  await expect(addDialog(page)).toBeVisible();
});
