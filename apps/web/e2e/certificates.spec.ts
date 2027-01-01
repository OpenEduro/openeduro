import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addLesson,
  addModule,
  addStudent,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN Phase 5, certificates (ADR 0057), on the demo platform: the tab "Certyfikat" (mockup CertificateEditor), the
// issued ones (CertificatesIssued), the student's own (StudentCertificate) and the public check (CertificateVerify).
// How a certificate's PDF looks is a manual case; here it only has to arrive. Every course and student is this run's own.
test.use({ locale: 'pl-PL' });
// Each test is a journey through the panel, a student's browser and the worker's emails.
test.describe.configure({ timeout: 120_000 });

const run = randomUUID().slice(0, 8);
/** A prefix of this run's own, so its numbers start at 1. */
const prefix = (letter: string) => `${letter}${run.slice(0, 6).toUpperCase()}`;
const LESSON = 'Wstęp';

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const textbox = (scope: Page | Locator, name: string): Locator =>
  scope.getByRole('textbox', { name });
const button = (scope: Page | Locator, name: string): Locator =>
  scope.getByRole('button', { name, exact: true });

/** A published course of one audio lesson, which the student completes with its button. */
async function course(page: Page, title: string, slug: string): Promise<string> {
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Podstawy');
  await addLesson(page, 'Podstawy', LESSON, 'Audio');
  await publishCourse(page);
  return courseId;
}

/** In the course's tab (opened unless it is already), switches certificates on with this prefix and saves. */
async function turnOn(page: Page, courseId: string, numbers: string): Promise<void> {
  const tab = `/admin/courses/${courseId}/certificate`;
  if (new URL(page.url()).pathname !== tab) await page.goto(tab);
  await hydrated(button(page, 'Zapisz zmiany'));
  await page
    .getByRole('checkbox', { name: 'Wydawaj certyfikaty za ukończenie tego kursu' })
    .click();
  await textbox(page, 'Prefiks numeru').fill(numbers);
  await button(page, 'Zapisz zmiany').click();
  await expect(page.getByRole('status').getByText('✓ Zapisano zmiany')).toBeVisible();
}

async function complete(learner: Page, address: string): Promise<void> {
  await learner.goto(address);
  await learner.getByRole('main').getByRole('link', { name: LESSON }).click();
  const done = button(learner, 'Oznacz jako ukończoną');
  await hydrated(done);
  await done.click();
  await expect(learner.getByText('✓ Ukończona').first()).toBeVisible();
}

test('somebody who completed the course before gets a certificate once they type their name', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z certyfikatem ${run}`;
  const slug = `z-certyfikatem-${run}`;
  const courseId = await course(page, title, slug);
  const student = newStudent(run, 'absolwent');
  await addStudent(page, courseId, student.email);
  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await complete(learner, `${area}/learn/courses/${slug}`);

  // The form: what is wrong at its field, and the certificate beside it as the creator types.
  await page.goto(`/admin/courses/${courseId}/certificate`);
  await hydrated(button(page, 'Zapisz zmiany'));
  await page.getByRole('radio', { name: /^Ciepły/ }).click();
  await textbox(page, 'Nagłówek certyfikatu').fill('Certyfikat odwagi');
  await expect(
    page.getByRole('region', { name: 'Podgląd certyfikatu' }).getByText('Certyfikat odwagi'),
  ).toBeVisible();
  await textbox(page, 'Prefiks numeru').fill('a');
  await button(page, 'Zapisz zmiany').click();
  await expect(textbox(page, 'Prefiks numeru')).toBeFocused();
  await expectAccessible(page, 'certificate editor with an error');
  await turnOn(page, courseId, prefix('A'));
  const sample = await page.request.get(`/admin/courses/${courseId}/certificate/sample`);
  expect(sample.headers()['content-type']).toBe('application/pdf');
  expect((await sample.body()).subarray(0, 5).toString()).toBe('%PDF-');

  // Nothing goes out by itself to somebody who completed the course before.
  await expect(
    page.getByText('1 osoba już ukończyła ten kurs i nie ma certyfikatu.'),
  ).toBeVisible();
  await expectAccessible(page, 'certificate editor');
  await button(page, 'Wydaj certyfikat').click();
  await button(page.getByRole('dialog'), 'Wydaj certyfikat').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(page.getByRole('link', { name: /^Wydane certyfikaty/ })).toBeFocused();

  // The account has no name yet, so the certificate waits for it.
  const own = `${area}/learn/courses/${slug}/certificate`;
  const name = textbox(learner, 'Imię i nazwisko');
  await expect(async () => {
    await learner.goto(own);
    await expect(name).toBeVisible({ timeout: 1000 });
  }).toPass();
  await hydrated(button(learner, 'Wydaj certyfikat'));
  await name.fill('Żaneta');
  await button(learner, 'Wydaj certyfikat').click();
  await expect(name).toBeFocused();
  await expect(learner.getByText('Wpisz imię i nazwisko.', { exact: true })).toBeVisible();
  await expectAccessible(learner, 'name for the certificate');
  await name.fill('Żaneta Źrebięca-Łąk');
  await button(learner, 'Wydaj certyfikat').click();
  await expect(learner).toHaveURL(/\/learn\/certificates\/[0-9a-f-]{36}$/);
  const certificate = learner.getByRole('article', { name: /Certyfikat odwagi/ });
  await expect(certificate).toContainText('Żaneta Źrebięca-Łąk');
  const number = `${prefix('A')}-${new Date().getFullYear()}-000001`;
  await expect(certificate).toContainText(number);
  await expectAccessible(learner, 'student certificate');

  const download = learner.waitForEvent('download');
  await learner.getByRole('link', { name: 'Pobierz PDF' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`${number}.pdf`);
  expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');

  // The email leads to the certificate, and its link proves it to anyone, with the whole name.
  const email = await emailWithSubject(request, student.email, /^Gratulacje! Twój certyfikat/);
  expect(email.text).toContain(number);
  const verifyUrl = /https?:\/\/\S+\/c\/[0-9A-Z]{16}/.exec(email.text)?.[0] ?? '';
  const anyone = await newBrowser(browser, baseURL);
  const answer = await anyone.goto(verifyUrl);
  expect(answer?.headers()['x-robots-tag']).toContain('noindex');
  await expect(anyone.getByRole('heading', { name: '✓ Certyfikat ważny' })).toBeVisible();
  await expect(anyone.getByText('Żaneta Źrebięca-Łąk')).toBeVisible();
  await expectAccessible(anyone, 'verification by the link');
  // Nobody else opens the student's page or PDF.
  expect((await page.request.get(`${learner.url()}/pdf`)).status()).toBe(404);

  // By the number, which others can guess, only the initials.
  await anyone.getByRole('link', { name: 'Sprawdź inny certyfikat' }).click();
  await hydrated(button(anyone, 'Sprawdź'));
  await textbox(anyone, 'Numer certyfikatu').fill('123');
  await button(anyone, 'Sprawdź').click();
  await expect(textbox(anyone, 'Numer certyfikatu')).toBeFocused();
  await textbox(anyone, 'Numer certyfikatu').fill(number.toLowerCase());
  await button(anyone, 'Sprawdź').click();
  await expect(anyone.getByText('Ż. Ź. Ł.')).toBeVisible();
  await expect(anyone.getByText('Żaneta')).toHaveCount(0);
  await expectAccessible(anyone, 'verification by the number');
  await textbox(anyone, 'Numer certyfikatu').fill(number.replace(/1$/, '9'));
  await button(anyone, 'Sprawdź').click();
  await expect(anyone.getByRole('heading', { name: 'Nie znaleziono certyfikatu' })).toBeVisible();

  // The student's home leads to it from the course's card.
  await learner.goto(`${area}/learn`);
  await learner.getByRole('link', { name: `Zobacz certyfikat: ${title}` }).click();
  await expect(certificate).toBeVisible();
});

test('by hand to somebody who has not finished, a name corrected, then revoked', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const slug = `recznie-${run}`;
  const courseId = await course(page, `Kurs ręczny ${run}`, slug);
  const student = newStudent(run, 'reczny');
  await addStudent(page, courseId, student.email);
  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);

  // Until the course has certificates, its page has no such tab.
  await learner.goto(`${area}/learn/courses/${slug}`);
  await expect(learner.getByRole('link', { name: LESSON })).toBeVisible();
  await expect(learner.getByRole('link', { name: 'Certyfikat', exact: true })).toHaveCount(0);
  await page.goto(`/admin/courses/${courseId}/certificate/issued`);
  await expect(page.getByText('Nie ma jeszcze certyfikatów')).toBeVisible();
  await expect(button(page, 'Wydaj ręcznie')).toHaveCount(0);
  await turnOn(page, courseId, prefix('B'));
  await learner.reload();
  await learner.getByRole('link', { name: 'Certyfikat', exact: true }).click();
  await expect(learner.getByRole('heading', { name: 'Do certyfikatu brakuje' })).toBeVisible();
  await expect(learner.getByRole('listitem').filter({ hasText: 'Podstawy' })).toContainText(
    '0 z 1',
  );
  await expectAccessible(learner, 'what the certificate needs');

  await page.getByRole('link', { name: 'Wydane certyfikaty (0)' }).click();
  const open = button(page, 'Wydaj ręcznie');
  await hydrated(open);
  await open.click();
  const issue = page.getByRole('dialog', { name: 'Wydaj certyfikat ręcznie' });
  const email = textbox(issue, 'E-mail kursanta');
  await email.fill(`nikt-${run}@example.com`);
  await button(issue, 'Wydaj certyfikat').click();
  await expect(issue.getByText('Nie ma kursanta z tym adresem w tym kursie.')).toBeVisible();
  await expect(email).toBeFocused();
  await email.fill(student.email);
  await button(issue, 'Wydaj certyfikat').click();
  const name = textbox(issue, 'Imię i nazwisko na certyfikacie');
  await expect(name).toBeFocused();
  await name.fill('Jan Kowalsky');
  await button(issue, 'Wydaj certyfikat').click();
  await issue.getByRole('checkbox', { name: /^Ta osoba nie ukończyła kursu/ }).click();
  await expectAccessible(page, 'issuing by hand');
  await button(issue, 'Wydaj certyfikat').click();
  await expect(issue).toHaveCount(0);
  await expect(open).toBeFocused();
  const row = page.getByRole('listitem').filter({ hasText: '-000001' });
  await expect(row).toContainText('Jan Kowalsky');
  await expect(row).toContainText('Ważny');

  const menu = row.getByRole('button', { name: /^Akcje/ });
  await menu.click();
  await page.getByRole('menuitem', { name: 'Popraw imię i nazwisko' }).click();
  const rename = page.getByRole('dialog', { name: 'Popraw imię i nazwisko' });
  await textbox(rename, 'Imię i nazwisko').fill('Jan Kowalski');
  await button(rename, 'Zapisz').click();
  await expect(row).toContainText('Jan Kowalski');

  const search = page.getByRole('searchbox', { name: /^Szukaj: numer/ });
  await search.fill('nowak');
  await expect(page.getByText('Brak wyników dla „nowak”').first()).toBeVisible();
  await button(page, 'Wyczyść wyszukiwanie').click();
  await search.fill('kowalski');
  await expect(page).toHaveURL(/q=kowalski/);
  await expect(row).toBeVisible();

  await menu.click();
  await page.getByRole('menuitem', { name: 'Odwołaj' }).click();
  const revoke = page.getByRole('dialog', { name: 'Odwołać certyfikat?' });
  await button(revoke, 'Odwołaj certyfikat').click();
  await expect(revoke.getByText('Wybierz powód.')).toBeVisible();
  await expect(revoke.getByText('Potwierdź skutki odwołania.')).toBeVisible();
  await expectAccessible(page, 'revoking with errors');
  await revoke.getByRole('combobox', { name: 'Powód odwołania' }).selectOption('other');
  await textbox(revoke, 'Opis').fill('Zła data kursu');
  await revoke.getByRole('checkbox', { name: /^Rozumiem/ }).click();
  await button(revoke, 'Odwołaj certyfikat').click();
  await expect(revoke).toHaveCount(0);
  await expect(row).toContainText('Odwołany');
  await expect(menu).toBeFocused();
  await expectAccessible(page, 'issued certificates');

  // The student is told why; the public page says only that it was revoked.
  const mail = await emailWithSubject(request, student.email, /^Certyfikat .* został odwołany$/);
  expect(mail.text).toContain('Zła data kursu');
  await learner.goto(`${area}/learn/courses/${slug}/certificate`);
  await expect(learner.getByText(/^Ten certyfikat został odwołany/)).toBeVisible();
  await expect(learner.getByRole('link', { name: 'Pobierz PDF' })).toHaveCount(0);
  expect((await learner.request.get(`${learner.url()}/pdf`)).status()).toBe(404);
  const issued = await emailWithSubject(request, student.email, /^Gratulacje! Twój certyfikat/);
  await learner.goto(/https?:\/\/\S+\/c\/[0-9A-Z]{16}/.exec(issued.text)?.[0] ?? '');
  await expect(learner.getByRole('heading', { name: '✕ Certyfikat odwołany' })).toBeVisible();
  await expect(learner.getByText('Zła data kursu')).toHaveCount(0);
});

test('a course from the template "Kurs z certyfikatem" has an exam and issues certificates', async ({
  page,
}) => {
  await page.goto('/admin/courses/new');
  const create = button(page, 'Utwórz kurs');
  await hydrated(create);
  await textbox(page, 'Nazwa kursu').fill(`Kurs z egzaminem ${run}`);
  await textbox(page, 'Adres kursu').fill(`z-egzaminem-${run}`);
  await page.getByRole('radio', { name: /^Kurs z certyfikatem/ }).click();
  await create.click();
  await expect(
    page.getByRole('list', { name: /^Lekcje modułu .*Egzamin/ }).getByText('Egzamin końcowy'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Certyfikat', exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Wydawaj certyfikaty za ukończenie tego kursu' }),
  ).toBeChecked();
  await expect(textbox(page, 'Nagłówek certyfikatu')).toHaveValue(`Kurs z egzaminem ${run}`);
});
