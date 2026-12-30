import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  clientIp,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
  TOMASZ,
} from './support';

// PLAN 3 students (ADR 0038) on the demo platform: the list with its tabs, search and CSV and "Dodaj kursanta"
// (mockup Students), a student's page with accesses, tags and note (mockup StudentDetail), the CSV import, and
// students in the panel search. What an order pays for is in orders.spec.ts. The e2e database is reused between
// runs, so every course and student is this run's own and the tests search by them.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const STUDENTS = '/admin/students';
const STUDENT_URL = /\/admin\/students\/[0-9a-f-]{36}$/;
const course = { title: `Kurs dla ludzi ${run}`, slug: `ludzie-${run}` };
const tag = `żółty-${run}`;
const person = { email: newStudent(run, 'osoba').email, name: `Łucja Osoba ${run}` };
let studentPath = '';

const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name });
const snackbar = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Szukaj: imię, e-mail, tag…' });

async function searchStudents(page: Page, term: string): Promise<void> {
  await hydrated(search(page));
  await search(page).fill(term);
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(term);
}

/** Chooses a made CSV on the import screen. */
async function chooseCsv(page: Page, content: string | Buffer): Promise<void> {
  const field = page.getByLabel(/^Plik CSV/);
  await hydrated(field);
  await field.setInputFiles({
    name: 'kursanci.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(content),
  });
}

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('the creator adds a student with a course and an email, then finds them by tag and in the CSV', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await newCourse(page, course.title, course.slug, 'video');
  await publishCourse(page);
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Kursanci', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kursanci');
  await expect(page).toHaveTitle('Kursanci · OpenEduro');
  await expectAccessible(page, 'Students');

  // An empty dialog names each field; the focus goes to the first.
  const add = page.getByRole('button', { name: 'Dodaj kursanta' });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Dodaj kursanta' });
  const submit = dialog.getByRole('button', { name: 'Dodaj', exact: true });
  await submit.click();
  const name = dialog.getByRole('textbox', { name: 'Imię i nazwisko' });
  const email = dialog.getByRole('textbox', { name: 'E-mail' });
  const consent = dialog.getByRole('checkbox', { name: /zgodziła się na kontakt/ });
  await expect(name).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(name).toBeFocused();
  await expect(email).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(consent).toHaveAccessibleDescription(
    'Dodaj tylko osoby, które zgodziły się na kontakt.',
  );
  await expectAccessible(page, 'Students, add dialog with errors');

  // The email about access is offered with an access only; someone already on the list is refused.
  await name.fill(person.name);
  await email.fill(TOMASZ.email);
  await dialog.getByRole('textbox', { name: 'Tagi' }).fill('zły tag!');
  await consent.click();
  await submit.click();
  const tags = dialog.getByRole('textbox', { name: 'Tagi' });
  await expect(tags).toHaveAccessibleDescription(/Tagi: małe litery/);
  await tags.fill(`Wiosna, ${tag}`);
  await expect(dialog.getByRole('checkbox', { name: 'Wyślij e-mail z dostępem' })).toHaveCount(0);
  await submit.click();
  await expect(email).toHaveAccessibleDescription('Kursant z tym e-mailem już jest na liście.');

  await email.fill(person.email);
  await dialog
    .getByRole('combobox', { name: 'Dostęp do' })
    .selectOption({ label: `Kurs: ${course.title}` });
  await expect(dialog.getByRole('checkbox', { name: 'Wyślij e-mail z dostępem' })).toBeChecked();
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, 'Dodano kursanta.')).toBeVisible();
  await expect(add).toBeFocused();
  await emailWithSubject(request, person.email, new RegExp(course.title));

  // Found by the tag, with one product; not among the active ones, as they have not signed in.
  await searchStudents(page, tag);
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: person.email });
  await expect(row).toContainText(`wiosna, ${tag}`);
  await expect(row).toContainText('Nieaktywny');
  await expect(row).toContainText('jeszcze nie');
  await expectAccessible(page, 'Students found');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Eksport CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('kursanci.csv');
  const lines = (await readFile(await download.path(), 'utf8')).split('\r\n').filter(Boolean);
  expect(lines[0]).toBe(
    '﻿Imię i nazwisko,E-mail,Produkty,Wydane,Tagi,Od,Ostatnio,Status,Zgoda marketingowa od',
  );
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain(`${person.name},${person.email},1,`);

  const tabs = page.getByRole('group', { name: 'Aktywność kursantów' });
  await tabs.getByRole('button', { name: 'Aktywni', exact: true }).click();
  await expect(page.locator('strong', { hasText: `Brak wyników dla „${tag}”` })).toBeVisible();
  await tabs.getByRole('button', { name: 'Nieaktywni' }).click();
  await row.getByRole('link', { name: person.name }).click();
  await expect(page).toHaveURL(STUDENT_URL);
  studentPath = new URL(page.url()).pathname;
});

test("a student's page: tags and note, access taken away and given back", async ({ page }) => {
  await page.goto(studentPath);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(person.name);
  await expect(page.getByRole('link', { name: 'Wyślij e-mail' })).toHaveAttribute(
    'href',
    `mailto:${person.email}`,
  );
  const accesses = region(page, /^Dostępy/);
  await expect(accesses).toContainText(`Kurs: ${course.title}`);
  await expect(accesses).toContainText('bez limitu');
  await expectAccessible(page, 'StudentDetail');

  const tags = page.getByRole('textbox', { name: 'Tagi' });
  const note = page.getByRole('textbox', { name: 'Notatka prywatna' });
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await tags.fill('dwa słowa');
  await note.fill('x'.repeat(1001));
  await save.click();
  await expect(tags).toHaveAccessibleDescription(/Tagi: małe litery/);
  await expect(tags).toBeFocused();
  await expect(note).toHaveAccessibleDescription(/Maksymalnie 1000 znaków/);
  await tags.fill(`${tag}, VIP`);
  await note.fill('Poznana na targach.');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Zapisano zmiany' })).toBeVisible();
  await page.reload();
  await expect(tags).toHaveValue(`${tag}, vip`);
  await expect(note).toHaveValue('Poznana na targach.');

  // Taken away after its confirmation; the access stays listed as ended.
  const revoke = accesses.getByRole('button', { name: `Odbierz dostęp: ${course.title}` });
  await hydrated(revoke);
  await revoke.click();
  const confirm = page.getByRole('dialog', { name: `Odebrać dostęp do „${course.title}”?` });
  await expectAccessible(page, 'StudentDetail, taking access away');
  await confirm.getByRole('button', { name: 'Odbierz' }).click();
  await expect(snackbar(page, 'Odebrano dostęp.')).toBeVisible();
  await expect(accesses).toContainText('zakończony');
  await expect(revoke).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Dostępy/ })).toBeFocused();

  // Given back, then refused while it lasts.
  const grant = page.getByRole('button', { name: 'Przyznaj dostęp' });
  const dialog = page.getByRole('dialog', { name: 'Przyznaj dostęp' });
  const item = dialog.getByRole('combobox', { name: 'Produkt' });
  const give = dialog.getByRole('button', { name: 'Przyznaj', exact: true });
  await grant.click();
  await give.click();
  await expect(item).toHaveAccessibleDescription('Wybierz produkt.');
  await item.selectOption({ label: `Kurs: ${course.title}` });
  await dialog.getByRole('checkbox', { name: 'Wyślij e-mail z dostępem' }).click();
  await give.click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, 'Przyznano dostęp.')).toBeVisible();
  await expect(grant).toBeFocused();
  await expect(accesses).toContainText('bez limitu');
  await grant.click();
  await item.selectOption({ label: `Kurs: ${course.title}` });
  await give.click();
  await expect(item).toHaveAccessibleDescription('Ta osoba ma już ten dostęp.');
  await expectAccessible(page, 'StudentDetail, grant refused');
});

test('the import previews the file, runs in the background and reports', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(STUDENTS);
  await page.getByRole('link', { name: 'Import CSV' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Import kursantów');
  // A run stopped halfway can leave its report behind.
  const close = page.getByRole('button', { name: 'Zamknij raport' });
  const start = page.getByRole('button', { name: 'Importuj' });
  await expect(close.or(start)).toBeVisible();
  if (await close.isVisible()) {
    await hydrated(close);
    await close.click();
  }

  await hydrated(start);
  await start.click();
  const file = page.getByLabel(/^Plik CSV/);
  await expect(file).toHaveAccessibleDescription(/Wybierz plik\./);
  await chooseCsv(page, 'imię;telefon\nAnna;123\n');
  await expect(file).toHaveAccessibleDescription(/Brakuje kolumny „email”/);

  // Saved by Polish Excel: semicolons and Windows-1250 ("Żak" and "ł" as single bytes).
  const first = newStudent(run, 'import-a').email;
  const second = newStudent(run, 'import-b').email;
  const csv = [
    'E-mail;Tagi;Name',
    `${first};import-${run};\xafak Pierwsza`,
    `${second};import-${run};Druga`,
    `${person.email};import-${run};Inne Imie`,
    `${first};;Powtorzona`,
    'nie-adres;;Ktos',
    '',
  ].join('\r\n');
  await chooseCsv(page, Buffer.from(csv, 'latin1'));
  await expect(page.getByText('3 wiersze gotowe do importu')).toBeVisible();
  const wrong = page.getByRole('list', { name: '2 wiersze pominiemy' });
  await expect(wrong).toContainText(`Wiersz 5: ${first}`);
  await expect(wrong).toContainText('ten adres jest w pliku drugi raz');
  await expect(wrong).toContainText('niepoprawny adres e-mail');

  await page
    .getByRole('combobox', { name: 'Dostęp do' })
    .selectOption({ label: `Kurs: ${course.title}` });
  await expect(page.getByRole('checkbox', { name: 'Wyślij e-mail z dostępem' })).not.toBeChecked();
  await start.click();
  const consent = page.getByRole('checkbox', { name: /zgodziły się na kontakt/ });
  await expect(consent).toHaveAccessibleDescription(
    'Dodaj tylko osoby, które zgodziły się na kontakt.',
  );
  await expectAccessible(page, 'import with a preview');
  await consent.click();
  await start.click();

  const report = region(page, 'Import zakończony');
  await expect(report).toBeVisible({ timeout: 60_000 });
  await expect(report).toContainText('Dodani: 2');
  await expect(report).toContainText('Zaktualizowani: 1');
  await expect(report).toContainText('Odrzuceni: 0');
  await expectAccessible(page, 'import report');
  await close.click();
  await expect(start).toBeVisible();

  // Everyone has the tag; the person known before keeps their name and tags.
  await page.goto(STUDENTS);
  await searchStudents(page, `import-${run}`);
  const rows = page.getByRole('main').getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: first })).toContainText('Żak Pierwsza');
  const known = rows.filter({ hasText: person.email });
  await expect(known).toContainText(person.name);
  await expect(known).toContainText('vip');
});

test('the panel search, the data export and the course lead to the student', async ({ page }) => {
  await page.goto('/admin');
  const topbar = page.getByRole('search').getByRole('searchbox', { name: 'Szukaj' });
  await topbar.fill(tag);
  await topbar.press('Enter');
  const group = region(page, 'Kursanci');
  await group.getByRole('link', { name: new RegExp(person.name) }).click();
  await expect(page).toHaveURL(new RegExp(`${studentPath}$`));

  await region(page, /^Dostępy/)
    .getByRole('link', { name: `Kurs: ${course.title}` })
    .click();
  await page.getByRole('link', { name: 'Kursanci', exact: true }).last().click();
  await page.getByRole('link', { name: person.name }).click();
  await expect(page).toHaveURL(new RegExp(`${studentPath}$`));

  await page.goto('/admin/settings/data');
  const button = page.getByRole('button', { name: 'Pobierz dane (JSON)' });
  await hydrated(button);
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const exported = JSON.parse(await readFile(await download.path(), 'utf8')) as {
    platform: { students: { email: string; tags: string[]; note: string }[] };
  };
  expect(exported.platform.students).toContainEqual(
    expect.objectContaining({
      email: person.email,
      tags: expect.arrayContaining([tag, 'vip', `import-${run}`]) as string[],
      note: 'Poznana na targach.',
    }),
  );
});

test('on a phone the list and the student fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [STUDENTS, studentPath, `${STUDENTS}/import`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  }
});

test("a student gets neither the students' pages nor their files", async ({ browser, baseURL }) => {
  const learner = await newBrowser(browser, baseURL);
  const signedIn = await learner.request.post('/api/auth/sign-in/email', {
    data: TOMASZ,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(signedIn.status()).toBe(200);
  for (const path of [`${STUDENTS}/csv`, `${STUDENTS}/import/refused`]) {
    const refused = await learner.request.get(path, { maxRedirects: 0 });
    expect(refused.status()).toBe(307);
    expect(refused.headers()['location']).toMatch(/\/learn$/);
  }
  await learner.goto(studentPath);
  await expect(learner.getByText(person.email)).toHaveCount(0);
  // Nor does the student area show what the creator wrote about them.
  await learner.goto(`${demoStudentArea(baseURL)}/learn`);
  await expect(learner.getByText('Poznana na targach.')).toHaveCount(0);
  await learner.context().close();
});
