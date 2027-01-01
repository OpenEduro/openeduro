import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { totpCode } from '@openeduro/testing/totp';
import { expect, test, type Page } from '@playwright/test';
import { FAKE_CONNECTIONS } from '@openeduro/invoicing/testing';
import {
  alertBox,
  chooseFiles,
  clientIp,
  courseForSale,
  emailedLink,
  emailWithSubject,
  emailedSubject,
  expectAccessible,
  fileProduct,
  hydrated,
  newBrowser,
  pngImage,
  signInWithLink,
  todayIn,
} from '../support';

// PLAN items 1.6, 1.7 and 2.3c on an empty installation: a second server with its own database, because the
// open-source app allows one platform per installation (ADR 0014). The onboarding wizard (mockups Onboarding1–8)
// creates the platform and, in its "Pierwszy kurs" step, a first course; its owner then changes the account (mockup
// Account), turns on two-step verification and schedules the deletion (mockup DataPrivacy). The tests share that
// installation and its owner, so they run in order.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const PASSWORD = 'Correct horse 42';
const NEW_PASSWORD = 'Battery staple 43';
const PLATFORM = { name: 'Akademia Testowa', address: 'akademia-testowa' };

/** The platform's owner from the first test; the account tests change her password and email address. */
const owner = { email: '', password: PASSWORD };
/** Someone else who signed up before the platform existed, which closed sign-up (ADR 0047). */
const second = { email: '', password: PASSWORD };

/** Signs up, confirms the email and signs in through the auth API, in the page's browser context. */
async function newCreator(page: Page, baseURL: string, name: string): Promise<string> {
  const email = `onboarding-${randomUUID()}@example.com`;
  const headers = { origin: baseURL, 'x-forwarded-for': clientIp() };
  const signUp = await page.request.post('/api/auth/sign-up/email', {
    data: { name, email, password: PASSWORD },
    headers,
  });
  expect(signUp.status(), await signUp.text()).toBe(200);
  await page.request.get(await emailedLink(page.request, email, /\/api\/auth\/verify-email\?/));
  const signIn = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
    headers,
  });
  expect(signIn.status(), await signIn.text()).toBe(200);
  return email;
}

/** Signs in through the auth API, in the page's browser context. */
async function signInAs(
  page: Page,
  baseURL: string | undefined,
  account: { email: string; password: string },
): Promise<void> {
  const response = await page.request.post('/api/auth/sign-in/email', {
    data: account,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** Signs the owner in through the auth API. */
const signInAsOwner = (page: Page, baseURL: string | undefined) => signInAs(page, baseURL, owner);

/** Signs in on the login screen; with two-step verification on, it stops at the code screen. */
async function signInOnScreen(page: Page): Promise<void> {
  await page.goto('/login');
  await hydrated(page.getByRole('button', { name: 'Zaloguj się' }));
  await page.getByRole('textbox', { name: 'E-mail' }).fill(owner.email);
  await page.getByLabel('Hasło').fill(owner.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const steps = (page: Page) => page.getByRole('navigation', { name: 'Kroki konfiguracji' });
/** The page's own alerts; Next.js keeps its own (empty) route announcer with the same role. */
const alerts = (page: Page) =>
  page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'));

test('a new creator sets up the platform with skips, the dashboard lists what is left, and a second tab creates the first course', async ({
  page,
  baseURL,
}) => {
  // The wizard runs once per installation, so the skips and the first course share this journey.
  test.setTimeout(120_000);
  const host = new URL(baseURL ?? '').host;
  second.email = await newCreator(page, baseURL ?? '', 'Olga Druga');
  owner.email = await newCreator(page, baseURL ?? '', 'Ewa Testowa');

  // Without a platform the panel sends the creator to the wizard.
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(page).toHaveTitle('Konfiguracja platformy · OpenEduro');
  await expect(heading(page)).toHaveText('O Tobie');
  await expect(page.getByText('Krok 1 z 7')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Postęp konfiguracji' })).toBeVisible();
  await expectAccessible(page, 'about');

  // "O Tobie": "Inne" needs a description and at least one offer must stay ticked.
  await page.getByRole('radio', { name: 'Inne', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Kursy online' }).click();
  await page.getByRole('checkbox', { name: 'Konsultacje 1:1' }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();
  // No summary above the form: the first invalid field takes the focus.
  const roleOther = page.getByRole('textbox', { name: 'Napisz, czym się zajmujesz' });
  await expect(roleOther).toBeFocused();
  await expect(alerts(page)).toHaveCount(0);
  await expect(roleOther).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(
    page.getByRole('group', { name: 'Co chcesz sprzedawać?' }),
  ).toHaveAccessibleDescription('Zaznacz co najmniej jedną rzecz.');
  await expectAccessible(page, 'about with errors');
  await page.getByRole('button', { name: 'Pomiń na razie' }).click();

  // "Twoja platforma": required, validated with the shared rules and the reserved addresses.
  await expect(heading(page)).toHaveText('Twoja platforma');
  await expect(heading(page)).toBeFocused();
  await expect(steps(page).getByRole('listitem').first()).toContainText('pominięty');
  await expect(page.getByRole('button', { name: 'Pomiń na razie' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Dalej' }).click();
  const name = page.getByRole('textbox', { name: 'Nazwa platformy' });
  const address = page.getByRole('textbox', { name: 'Adres platformy' });
  await expect(name).toBeFocused();
  await expect(alerts(page)).toHaveCount(0);
  await name.fill(PLATFORM.name);
  await address.fill('admin');
  await expect(address).toHaveAccessibleDescription('Ten adres jest zajęty. Wybierz inny.');
  await address.fill('-ab');
  await expect(address).toHaveAccessibleDescription(
    'Od 3 do 32 znaków: małe litery, cyfry i myślniki (nie na początku ani na końcu).',
  );
  await address.fill(PLATFORM.address);
  await expect(page.getByText(`.${host}`, { exact: true })).toBeVisible();
  await expectAccessible(page, 'platform');
  await page.getByRole('button', { name: 'Dalej' }).click();

  // "Marka": white text must stay readable on the colour (WCAG AA).
  await expect(heading(page)).toHaveText('Marka');
  const color = page.getByRole('textbox', { name: 'Kolor główny' });
  await color.fill('#FFFF00');
  await expect(page.getByText('Kontrast z białym tekstem: 1,07:1 ✕ za niski')).toBeVisible();
  await page.getByRole('button', { name: 'Dalej' }).click();
  await expect(color).toHaveAccessibleDescription(
    'Za jasny: kontrast 1,07:1. Wybierz ciemniejszy odcień (min. 4,5:1).',
  );
  await page.getByRole('button', { name: 'Kolor #0F766E' }).click();
  await expect(color).toHaveValue('#0F766E');
  await expect(
    page.getByText(/^Kontrast z białym tekstem: \d,\d\d:1 ✓ wystarczający$/),
  ).toBeVisible();
  const preview = page.getByRole('region', { name: 'Podgląd strony kursanta' });
  await expect(preview).toContainText(PLATFORM.name);
  await expect(preview.getByText('Kontynuuj lekcję')).toBeVisible();

  // The logo (PLAN 2.2): a PNG or SVG of at least 256×256 px, checked by the server, shown in the preview.
  const uploadLogo = page.getByRole('button', { name: 'Wgraj logo' });
  await expect(uploadLogo).toHaveAccessibleDescription('SVG lub PNG, min. 256×256 px, do 2 MB');
  await chooseFiles(page, uploadLogo, {
    name: 'male-logo.png',
    mimeType: 'image/png',
    buffer: pngImage(100, 100),
  });
  await expect(alertBox(page)).toHaveText('Logo musi być plikiem PNG lub SVG, min. 256×256 px.');
  await chooseFiles(page, uploadLogo, {
    name: 'logo-akademia.png',
    mimeType: 'image/png',
    buffer: pngImage(300, 300),
  });
  await expect(page.getByText('logo-akademia.png · 300×300 px')).toBeVisible();
  await expect(alertBox(page)).toHaveCount(0);
  const logo = preview.getByRole('img', { name: `Logo platformy ${PLATFORM.name}` });
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(300);
  await expect(page.getByRole('button', { name: 'Usuń logo' })).toBeVisible();
  await expectAccessible(page, 'brand');
  await page.getByRole('button', { name: 'Dalej' }).click();

  // Leaving and coming back resumes at the next required step, with the saved answers.
  await expect(heading(page)).toHaveText('Język i waluta');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(heading(page)).toHaveText('Język i waluta');
  // A second tab on the wizard stays here while this one goes on; below, once the setup is finished, it goes on too
  // and creates the first course, as a creator with two tabs open would.
  const secondTab = await page.context().newPage();
  await secondTab.goto('/admin/onboarding');
  await expect(heading(secondTab)).toHaveText('Język i waluta');
  await page.bringToFront();
  await page.getByRole('button', { name: 'Wstecz' }).click();
  await expect(color).toHaveValue('#0F766E');
  await expect(page.getByText('logo-akademia.png · 300×300 px')).toBeVisible();
  await page.getByRole('button', { name: 'Wstecz' }).click();
  await expect(name).toHaveValue(PLATFORM.name);
  await expect(address).toHaveValue(PLATFORM.address);
  await page.getByRole('button', { name: 'Dalej' }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();

  // "Język i waluta": the last required step.
  await expect(heading(page)).toHaveText('Język i waluta');
  await page.getByRole('button', { name: 'Dalej' }).click();
  const language = page.getByRole('combobox', { name: 'Język domyślny' });
  const currency = page.getByRole('combobox', { name: 'Waluta' });
  await expect(language).toHaveAccessibleDescription('Wybierz język.');
  await expect(currency).toHaveAccessibleDescription('Wybierz walutę.');
  await expect(page.getByRole('combobox', { name: 'Strefa czasowa' })).toHaveValue('Europe/Warsaw');
  await language.selectOption('pl');
  await currency.selectOption('PLN');
  await expectAccessible(page, 'locale');
  await page.getByRole('button', { name: 'Dalej' }).click();

  // "Dane do faktur": optional; a private person sells without a NIP. Skipped for now.
  await expect(heading(page)).toHaveText('Dane do faktur');
  await expect(page.getByText('Krok 5 z 7')).toBeVisible();
  await page.getByRole('radio', { name: 'Osoba prywatna (działalność nierejestrowana)' }).click();
  await expect(page.getByRole('textbox', { name: 'NIP' })).toHaveCount(0);
  await expect(page.getByText(/^Działalność nierejestrowana:/)).toBeVisible();
  await expectAccessible(page, 'invoice');
  await page.getByRole('button', { name: 'Pomiń na razie' }).click();

  // "Płatności" (PLAN 3): optional; the installation is a Stripe Connect platform (the e2e stub). Skipped for now.
  await expect(heading(page)).toHaveText('Płatności');
  await expect(page.getByText('Krok 6 z 7')).toBeVisible();
  await expect(page.getByText('Nie połączono')).toBeVisible();
  await expect(page.getByText(/^Pieniądze od kursantów trafiają bezpośrednio/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Połącz Stripe' })).toBeVisible();
  await expectAccessible(page, 'payments');
  await page.getByRole('button', { name: 'Pomiń na razie' }).click();

  // "Pierwszy kurs" (PLAN 2.3c): optional, three ways to start and a name checked inline. Skipped here.
  await expect(heading(page)).toHaveText('Pierwszy kurs');
  await expect(page.getByText('Krok 7 z 7')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(3);
  await expect(page.getByRole('radio', { name: /^Kurs wideo/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Kurs z certyfikatem/ })).not.toBeChecked();
  await expect(page.getByRole('radio', { name: /^Pusty kurs/ })).not.toBeChecked();
  await page.getByRole('button', { name: 'Zakończ' }).click();
  const courseName = page.getByRole('textbox', { name: 'Nazwa kursu' });
  await expect(courseName).toBeFocused();
  await expect(alerts(page)).toHaveCount(0);
  await expect(courseName).toHaveAccessibleDescription('To pole jest wymagane.');
  await courseName.fill('Ab');
  await expect(courseName).toHaveAccessibleDescription('Minimum 3 znaki.');
  await expectAccessible(page, 'first course with an error');
  await page.getByRole('button', { name: 'Pomiń na razie' }).click();

  // "Gotowe" lists what was skipped; no course to open.
  await expect(heading(page)).toHaveText('Gotowe');
  await expect(steps(page).getByRole('listitem').nth(5)).toContainText('pominięty');
  await expect(steps(page).getByRole('listitem').nth(6)).toContainText('pominięty');
  await expect(page.getByText('Utwórz pierwszy kurs')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Otwórz kurs' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(
    `✓ ${PLATFORM.name} jest gotowa`,
  );
  await expect(page.getByText(`Adres: ${PLATFORM.address}.${host}`)).toBeVisible();
  await expect(page.getByText('Na pulpicie czeka lista „Pierwsze kroki”')).toBeVisible();
  await expectAccessible(page, 'done');
  await page.getByRole('link', { name: 'Przejdź do pulpitu' }).click();

  // The dashboard's setup list: the brand is done, the invoice data is not.
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Dzień dobry, Ewa' })).toBeVisible();
  const setup = page.getByRole('region', { name: /^Dokończ konfigurację/ });
  await expect(setup.getByRole('heading', { level: 2 })).toHaveText('Dokończ konfigurację · 1 z 6');
  await expect(setup.getByRole('link', { name: /Ustaw kolor marki/ })).toHaveCount(0);
  const invoiceTask = setup.getByRole('link', { name: /Dodaj dane do faktur/ });
  await expect(invoiceTask).toHaveAttribute('href', '/admin/onboarding?step=invoice');
  // The payments module adds its task (PLAN 3), the courses module its own: no course yet (PLAN 2.1).
  await expect(setup.getByRole('link', { name: /Połącz Stripe/ })).toHaveAttribute(
    'href',
    '/admin/settings/payments',
  );
  // Without an invoicing service no document is issued (PLAN 3 invoicing, ADR 0033).
  await expect(setup.getByRole('link', { name: /Podłącz program do faktur/ })).toHaveAttribute(
    'href',
    '/admin/settings/payments#invoicing-service',
  );
  await expect(setup.getByRole('link', { name: /Utwórz pierwszy kurs/ })).toHaveAttribute(
    'href',
    '/admin/courses/new',
  );
  await expectAccessible(page, 'dashboard with the setup list');

  // "Ukryj" is remembered for the platform.
  await setup.getByRole('button', { name: 'Ukryj' }).click();
  await expect(setup).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: /^Dokończ konfigurację/ })).toHaveCount(0);

  // A task opens its single step; saving returns to the dashboard.
  await page.goto('/admin/onboarding?step=invoice');
  await expect(heading(page)).toHaveText('Dane do faktur');
  await expect(steps(page)).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Nazwa firmy' }).fill('Ewa Testowa Szkolenia');
  const nip = page.getByRole('textbox', { name: 'NIP' });
  await nip.fill('1234563217');
  await page.getByRole('combobox', { name: 'Status VAT' }).selectOption('exempt');
  await expect(page.getByRole('note')).toContainText(
    'Przy zwolnieniu z VAT faktury będą bez podatku',
  );
  await page.getByRole('textbox', { name: 'Ulica i numer' }).fill('ul. Kwiatowa 5');
  await page.getByRole('textbox', { name: 'Kod pocztowy' }).fill('00-001');
  await page.getByRole('textbox', { name: 'Miejscowość' }).fill('Warszawa');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await expect(nip).toHaveAccessibleDescription('Nieprawidłowy NIP (błędna cyfra kontrolna).');
  await nip.fill('123-456-32-18');
  await expectAccessible(page, 'invoice step on its own');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // "Połącz Stripe" from the payments step on its own (PLAN 3): Stripe's onboarding (the stub's), then back here.
  await page.goto('/admin/onboarding?step=payments');
  await expect(heading(page)).toHaveText('Płatności');
  await page.getByRole('button', { name: 'Połącz Stripe' }).click();
  await expect(page).toHaveURL(/\/admin\/onboarding\?step=payments$/);
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
  await expect(page.getByText('Karty i portfele (Apple Pay, Google Pay)')).toBeVisible();
  await expectAccessible(page, 'payments step on its own');
  await page.getByRole('button', { name: 'Dalej' }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // The brand has its settings screen (PLAN 4): its step no longer opens on its own.
  await page.goto('/admin/onboarding?step=brand');
  await expect(page).toHaveURL(/\/admin$/);

  // A finished setup does not show the wizard again.
  await page.goto('/admin/onboarding');
  await expect(page).toHaveURL(/\/admin$/);

  // A new platform has no courses yet: the empty course list and dashboard card.
  await page.goto('/admin');
  const courses = page.getByRole('region', { name: 'Twoje kursy' });
  await expect(courses.getByRole('heading', { level: 3 })).toHaveText('Nie masz jeszcze kursów');
  await expect(courses.getByRole('link', { name: 'Utwórz kurs' })).toHaveAttribute(
    'href',
    '/admin/courses/new',
  );

  // Mockup ProductList, state "empty": one panel for courses and products (D4).
  await page
    .getByRole('navigation', { name: 'Menu główne' })
    .getByRole('link', { name: 'Produkty' })
    .click();
  await expect(page).toHaveURL(/\/admin\/products$/);
  await expect(heading(page)).toHaveText('Produkty');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Dodaj pierwszy produkt');
  await expect(page.getByRole('main').getByRole('searchbox')).toHaveCount(0);
  await expectAccessible(page, 'empty product list');

  // Mockup CourseList, state "empty": the courses' tab.
  const coursesTab = page.getByRole('button', { name: 'Kursy (0)' });
  await hydrated(coursesTab);
  await coursesTab.click();
  await expect(page).toHaveURL(/\/admin\/products\?type=courses$/);
  await expect(coursesTab).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Utwórz swój pierwszy kurs');
  await expect(
    page.getByText(
      'Kurs składa się z modułów i lekcji. Możesz zacząć od szablonu albo od pustego kursu.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('main').getByRole('searchbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Nowy' })).toBeEnabled();
  await expectAccessible(page, 'empty course list');
  await page.getByRole('link', { name: 'Utwórz kurs' }).click();
  await expect(page).toHaveURL(/\/admin\/courses\/new$/);
  // Nothing to copy yet.
  await expect(page.getByRole('radio', { name: /^Kopia kursu/ })).toBeDisabled();

  // The second tab, still on "Język i waluta", goes on and creates a video course in "Pierwszy kurs".
  await secondTab.bringToFront();
  await hydrated(secondTab.getByRole('button', { name: 'Dalej' }));
  await secondTab.getByRole('combobox', { name: 'Język domyślny' }).selectOption('pl');
  await secondTab.getByRole('combobox', { name: 'Waluta' }).selectOption('PLN');
  await secondTab.getByRole('button', { name: 'Dalej' }).click();
  await expect(heading(secondTab)).toHaveText('Dane do faktur');
  await secondTab.getByRole('button', { name: 'Pomiń na razie' }).click();
  await expect(heading(secondTab)).toHaveText('Płatności');
  await secondTab.getByRole('button', { name: 'Pomiń na razie' }).click();
  await expect(heading(secondTab)).toHaveText('Pierwszy kurs');
  await secondTab.getByRole('textbox', { name: 'Nazwa kursu' }).fill('Asertywna komunikacja');
  await expectAccessible(secondTab, 'first course');
  await secondTab.getByRole('button', { name: 'Zakończ' }).click();
  await expect(heading(secondTab)).toHaveText('Gotowe');
  await expect(steps(secondTab).getByRole('listitem').nth(6)).toContainText('ukończony');
  await expectAccessible(secondTab, 'done with a first course');
  await secondTab.getByRole('link', { name: 'Otwórz kurs' }).click();
  await expect(secondTab).toHaveURL(/\/admin\/courses\/[0-9a-f-]{36}$/);
  await expect(heading(secondTab)).toHaveText('Asertywna komunikacja');
  // The template's three modules, six lessons and a quiz, as a draft; one course, created once.
  await expect(secondTab.getByText(/^Kurs online · szkic · 3 moduły · 7 lekcji$/)).toBeVisible();
  await secondTab.goto('/admin/courses');
  await expect(
    secondTab.getByRole('main').getByRole('link', { name: 'Asertywna komunikacja' }),
  ).toHaveCount(1);
  await secondTab.close();
});

test('the brand settings save the name, colour, theme, language and logo of the platform', async ({
  page,
  baseURL,
}) => {
  await signInAsOwner(page, baseURL);
  await page.goto('/admin/settings/brand');
  const name = page.getByRole('textbox', { name: 'Nazwa platformy' });
  const color = page.getByRole('textbox', { name: 'Kolor główny' });
  const language = page.getByRole('combobox', { name: 'Język domyślny' });
  const theme = (title: RegExp) =>
    page.getByRole('radiogroup', { name: 'Motyw stron' }).getByRole('radio', { name: title });
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  const saved = page.getByRole('status').filter({ hasText: 'Zapisano zmiany' });
  await hydrated(save);
  await expect(name).toHaveValue(PLATFORM.name);
  const before = await color.inputValue();

  await name.fill('Akademia Po Zmianie');
  await color.fill('#1d4ed8');
  // The preview and the themes' dots follow the form before it is saved.
  await expect(page.getByRole('region', { name: 'Podgląd strony kursanta' })).toContainText(
    'Akademia Po Zmianie',
  );
  await expect(page.locator('[data-theme-swatch]').first()).toHaveCSS(
    'background-color',
    'rgb(29, 78, 216)',
  );
  await theme(/^Minimal/).click();
  await language.selectOption('en');
  await save.click();
  await expect(saved).toBeVisible();

  await page.reload();
  await hydrated(save);
  await expect(name).toHaveValue('Akademia Po Zmianie');
  await expect(color).toHaveValue('#1D4ED8');
  await expect(theme(/^Minimal/)).toBeChecked();
  await expect(language).toHaveValue('en');
  await expectAccessible(page, 'the brand settings, saved');

  // The logo is saved without "Zapisz zmiany".
  const removeLogo = page.getByRole('button', { name: 'Usuń logo' });
  if (await removeLogo.isVisible()) await removeLogo.click();
  await chooseFiles(page, page.getByRole('button', { name: 'Wgraj logo' }), {
    name: 'nowe-logo.png',
    mimeType: 'image/png',
    buffer: pngImage(256, 256),
  });
  await expect(page.getByText('nowe-logo.png · 256×256 px')).toBeVisible();
  await page.reload();
  await expect(page.getByText('nowe-logo.png · 256×256 px')).toBeVisible();

  // The student area carries the new name.
  const { host, protocol } = new URL(page.url());
  await page.goto(`${protocol}//${PLATFORM.address}.${host}/learn/login`);
  await expect(page.getByText('Akademia Po Zmianie').first()).toBeVisible();

  // The next tests know the platform as it was.
  await page.goto(`${baseURL}/admin/settings/brand`);
  await hydrated(save);
  await name.fill(PLATFORM.name);
  await color.fill(before);
  await theme(/^Default/).click();
  await language.selectOption('pl');
  await save.click();
  await expect(saved).toBeVisible();
});

test('the catalogue opens with the photo, headline and signature from the brand settings', async ({
  page,
  baseURL,
}) => {
  const { host, protocol } = new URL(baseURL ?? '');
  const catalogue = `${protocol}//${PLATFORM.address}.${host}/courses`;
  await page.goto(catalogue);
  await expect(heading(page)).toHaveText('Kursy i produkty');

  await signInAsOwner(page, baseURL);
  await page.goto('/admin/settings/brand');
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  const saved = page.getByRole('status').filter({ hasText: 'Zapisano zmiany' });
  const headline = page.getByRole('textbox', { name: 'Nagłówek' });
  const tagline = page.getByRole('textbox', { name: 'Podpis' });
  await hydrated(save);
  await headline.fill('a'.repeat(101));
  await save.click();
  await expect(headline).toBeFocused();
  await expect(headline).toHaveAccessibleDescription('Maksymalnie 100 znaków (teraz 101).');
  await headline.fill('Pewność siebie w pracy');
  await tagline.fill('Ewa Testowa · trenerka komunikacji');
  await save.click();
  await expect(saved).toBeVisible();

  // The photo is saved without "Zapisz zmiany".
  await chooseFiles(page, page.getByRole('button', { name: 'Wybierz zdjęcie' }), {
    name: 'ewa.png',
    mimeType: 'image/png',
    buffer: pngImage(600, 400),
  });
  await expect(page.getByText('Dodano zdjęcie.')).toBeVisible();
  await expectAccessible(page, 'the brand settings with a photo');

  await page.goto(catalogue);
  await expect(heading(page)).toHaveText('Pewność siebie w pracy');
  await expect(page.getByText('Ewa Testowa · trenerka komunikacji')).toBeVisible();
  await expect(page).toHaveTitle(`Kursy i produkty · ${PLATFORM.name}`);
  const photo = page.getByRole('main').locator('img[src^="/media/"]').first();
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/media\//);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'Pewność siebie w pracy — Ewa Testowa · trenerka komunikacji',
  );
  await expectAccessible(page, 'the catalogue with its header');

  // Emptied again, the catalogue has its usual title.
  await page.goto(`${baseURL}/admin/settings/brand`);
  await hydrated(save);
  await page.getByRole('button', { name: 'Usuń zdjęcie' }).click();
  await expect(page.getByText('Usunięto zdjęcie.')).toBeVisible();
  await headline.fill('');
  await tagline.fill('');
  await save.click();
  await expect(saved).toBeVisible();
  await page.goto(catalogue);
  await expect(heading(page)).toHaveText('Kursy i produkty');
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
});

test('a second creator cannot create another platform on this installation', async ({
  page,
  baseURL,
}) => {
  await signInAs(page, baseURL, second);

  await page.goto('/admin');

  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(heading(page)).toHaveText('Ta instalacja ma już platformę');
  await expect(page.getByText('Poproś jej właściciela o zaproszenie do zespołu.')).toBeVisible();
  await expectAccessible(page, 'blocked');
  // The HTTP API refuses it too (ADR 0014).
  const created = await page.request.post('/api/auth/organization/create', {
    data: { name: 'Druga platforma', slug: 'druga-platforma' },
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(created.status()).toBe(403);

  await page.getByRole('button', { name: 'Wyloguj', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);

  // The platform closed sign-up (ADR 0047).
  await expect(page.getByRole('link', { name: 'Załóż konto' })).toHaveCount(0);
  await page.goto('/register');
  await expect(heading(page)).toHaveText('Rejestracja jest zamknięta');
});

test('the first coupon: a dialog opened while the list still loads stays open, with what was typed', async ({
  page,
  baseURL,
}) => {
  await signInAsOwner(page, baseURL);
  await page.goto('/admin/coupons');
  const create = page.getByRole('button', { name: '+ Nowy kupon' });
  const dialog = page.getByRole('dialog', { name: 'Nowy kupon' });
  const code = dialog.getByRole('textbox', { name: 'Kod' });
  await expect(page.getByText('Aktywne', { exact: true })).toHaveCount(0);
  await hydrated(create);
  // Closed without saving, the focus is back on the button.
  await create.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();

  // The list with the first coupon answers only once the second dialog is open.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/admin\/coupons\?.*_rsc=/, async (route) => {
    await held;
    await route.continue();
  });
  await create.click();
  await code.fill('PIERWSZY');
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill('10');
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Kupon PIERWSZY utworzony.' }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  // The button pressed is about to go with the empty state: the focus waits on the heading.
  await expect(page.getByRole('heading', { level: 1, name: 'Kupony' })).toBeFocused();
  await create.click();
  await code.fill('DRUGI');
  answer();
  // Behind the open dialog the list has no roles: found by its text.
  await expect(page.getByText('PIERWSZY', { exact: true })).toBeVisible();
  await expect(code).toHaveValue('DRUGI');

  // The button that opened it is gone with the empty state; the focus goes to the one above the list.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(create).toHaveCount(1);
  await expect(create).toBeFocused();
});

test('an unregistered seller issues bills: no company at checkout, "Chcę rachunek", and the sales record', async ({
  page,
  browser,
  baseURL,
}) => {
  // PLAN 3 invoicing (ADR 0033) here, on a platform of its own: the demo platform keeps a business seller for the
  // other specs (e2e/invoicing.spec.ts).
  test.setTimeout(180_000);
  const run = randomUUID().slice(0, 8);
  await signInAsOwner(page, baseURL);
  await page.goto('/admin/settings/payments');
  const data = page.getByRole('region', { name: 'Dane do faktur', exact: true });
  await hydrated(data.getByRole('button', { name: 'Zapisz zmiany' }));
  await data.getByRole('radio', { name: /^Osoba prywatna/ }).click();
  await expect(data.getByRole('note')).toContainText('Działalność nierejestrowana');
  await data.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ewa Testowa');
  await data.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(data.getByRole('status')).toHaveText('✓ Zapisano zmiany');
  // Only an unregistered seller keeps the sales record; no revenue-limit warning (developer's decision).
  await page.reload();
  const record = page.getByRole('region', { name: 'Ewidencja sprzedaży' });
  await expect(record).toContainText('Brak sprzedaży w tym kwartale.');

  // inFakt issues no bills: the form warns. wFirma does.
  const service = page.getByRole('region', { name: 'Program do faktur', exact: true });
  const connect = service.getByRole('button', { name: 'Połącz', exact: true });
  await hydrated(connect);
  await service.getByRole('radio', { name: /^inFakt/ }).click();
  await expect(service.getByText(/^inFakt nie wystawia rachunków\./)).toBeVisible();
  await service.getByRole('radio', { name: /^wFirma/ }).click();
  await expect(service.getByText(/^inFakt nie wystawia rachunków\./)).toHaveCount(0);
  await service.getByRole('textbox', { name: 'ID firmy' }).fill(FAKE_CONNECTIONS.wfirma.companyId);
  await service.getByLabel('Access key').fill(FAKE_CONNECTIONS.wfirma.accessKey);
  await service.getByLabel('Secret key').fill(FAKE_CONNECTIONS.wfirma.secretKey);
  await service.getByLabel('App key').fill(FAKE_CONNECTIONS.wfirma.appKey);
  await connect.click();
  await expect(service).toContainText('Połączono: wFirma');

  // A buyer sees no "Firma" and asks for a bill in their own name.
  const slug = `rachunek-${run}`;
  await courseForSale(page, `Kurs na rachunek ${run}`, slug);
  const email = `rachunek-${run}@example.com`;
  const buyer = await newBrowser(browser, baseURL);
  const area = `http://${PLATFORM.address}.${new URL(baseURL ?? '').host}`;
  await buyer.goto(`${area}/checkout?add=course:${slug}`);
  await hydrated(buyer.getByRole('button', { name: 'Dalej' }));
  const wantsBill = buyer.getByRole('checkbox', { name: 'Chcę rachunek' });
  await expect(wantsBill).toBeVisible();
  await expect(buyer.getByRole('radio', { name: /^Firma/ })).toHaveCount(0);
  await expect(buyer.getByText(/Ceny zawierają VAT/)).toHaveCount(0);
  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill('Iza Rachunkowa');
  await wantsBill.click();
  await expect(buyer.getByRole('textbox', { name: 'Imię i nazwisko na rachunku' })).toHaveValue(
    'Iza Rachunkowa',
  );
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  const street = buyer.getByRole('textbox', { name: 'Ulica i numer' });
  await expect(street).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(street).toBeFocused();
  await street.fill('Polna 3');
  await buyer.getByRole('textbox', { name: 'Kod pocztowy' }).fill('30-001');
  await buyer.getByRole('textbox', { name: 'Miejscowość' }).fill('Kraków');
  await expect(buyer.getByText('Rachunek wyślemy e-mailem.')).toBeVisible();
  await expectAccessible(buyer, 'checkout of an unregistered seller');
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  await buyer.getByRole('button', { name: /^Zapłać 497,00\szł$/ }).click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_/);

  // wFirma issues the bill; the day's sale shows in the quarter's record, and in its CSV.
  await expect(async () => {
    await page.goto('/admin/settings/payments');
    const row = page
      .getByRole('region', { name: 'Dokumenty' })
      .getByRole('row')
      .filter({ hasText: email });
    await expect(row).toContainText('Rachunek', { timeout: 1_000 });
    await expect(row).toContainText('Wystawiony', { timeout: 1_000 });
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000, 3_000] });
  const today = todayIn();
  const [year = 0, month = 1] = today.split('-').map(Number);
  const quarter = Math.ceil(month / 3);
  const table = record.getByRole('table', {
    name: `PLN · ${['I', 'II', 'III', 'IV'][quarter - 1]} kwartał ${year}`,
  });
  const day = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${today}T00:00:00Z`),
  );
  await expect(table.getByRole('row').filter({ hasText: day })).toContainText(/497,00\szł/);
  await expectAccessible(page, 'settings of an unregistered seller');
  // Saved without leaving the page; every cell quoted, as in the CSV of paid orders.
  await hydrated(record.getByRole('button', { name: 'Pobierz CSV' }));
  const downloading = page.waitForEvent('download');
  await record.getByRole('button', { name: 'Pobierz CSV' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`sales-record-${year}-${quarter}.csv`);
  const csv = await readFile((await download.path()) ?? '', 'utf8');
  expect(csv).toContain(`"PLN","${today}","497.00","497.00"`);
  await expect(record.getByRole('status')).toHaveText('Pobieranie rozpoczęte.');
  await buyer.context().close();
});

test('buyers accept the creator’s documents, and a student withdraws the consent to news and offers', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  // ADR 0042 here, on a platform of its own: with the documents set, every purchase must accept them.
  test.setTimeout(180_000);
  const run = randomUUID().slice(0, 8);
  const privacy = 'https://example.com/polityka';
  await signInAsOwner(page, baseURL);
  const slug = `zgody-${run}`;
  await courseForSale(page, `Kurs ze zgodami ${run}`, slug);

  // The page opened before the documents are set: the buyer is asked again, never charged without them.
  const buyer = await newBrowser(browser, baseURL);
  const area = `http://${PLATFORM.address}.${new URL(baseURL ?? '').host}`;
  const email = `zgody-${run}@example.com`;
  await buyer.goto(`${area}/checkout?add=course:${slug}`);
  const next = buyer.getByRole('button', { name: 'Dalej' });
  await hydrated(next);
  await expect(buyer.getByRole('checkbox', { name: /^Akceptuję/ })).toHaveCount(0);

  await page.goto('/admin/settings/legal');
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await expect(page.getByText(/^Nie masz tu jeszcze regulaminu/)).toBeVisible();
  const terms = page
    .getByRole('textbox', { name: 'Regulamin' })
    .or(page.getByRole('combobox', { name: 'Regulamin' }));
  const policy = page
    .getByRole('textbox', { name: 'Polityka prywatności' })
    .or(page.getByRole('combobox', { name: 'Polityka prywatności' }));
  await terms.fill('http://example.com/regulamin');
  await policy.fill(privacy);
  await save.click();
  await expect(terms).toBeFocused();
  await expect(terms).toHaveAccessibleDescription(/^Podaj adres zaczynający się od https/);
  await terms.fill('/regulamin');
  await save.click();
  await expect(terms).toHaveAccessibleDescription('Nie ma opublikowanej strony pod tym adresem.');
  await expectAccessible(page, 'legal settings with an error');
  await terms.fill('https://example.com/regulamin');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await expect(page.getByText(/^Nie masz tu jeszcze regulaminu/)).toHaveCount(0);

  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill('Zoja Zgodna');
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await next.click();
  await expect(alertBox(buyer)).toHaveText(
    'Sprzedawca zmienił dokumenty. Sprawdź je i spróbuj jeszcze raz.',
  );
  const accept = buyer.getByRole('checkbox', {
    name: /^Akceptuję regulamin .*i politykę prywatności/,
  });
  await expect(accept).not.toBeChecked();
  await next.click();
  await expect(accept).toHaveAccessibleDescription('Zaznacz, aby przejść dalej.');
  await expect(accept).toBeFocused();
  await expect(buyer.getByRole('link', { name: /^regulamin/ })).toHaveAttribute(
    'href',
    'https://example.com/regulamin',
  );
  await expect(buyer.getByRole('navigation', { name: 'Dokumenty' }).getByRole('link')).toHaveText([
    'Regulamin',
    'Polityka prywatności',
  ]);
  await expectAccessible(buyer, 'checkout with consents');
  await accept.click();
  const news = buyer.getByRole('checkbox', { name: /^Chcę dostawać e-mailem nowości i oferty/ });
  await expect(news).not.toBeChecked();
  await news.click();
  await next.click();
  await buyer.getByRole('button', { name: /^Zapłać 497,00\szł$/ }).click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_/);

  const confirmation = await emailWithSubject(request, email, /^Zamówienie #\d+ — potwierdzenie$/);
  expect(confirmation.text).toContain('Twoja zgoda przy zamówieniu: „Chcę dostać dostęp od razu');
  expect(confirmation.text).toContain('Regulamin: https://example.com/regulamin');
  expect(confirmation.text).toContain(`Polityka prywatności: ${privacy}`);

  const agreed = `/admin/students?tab=marketing&q=${encodeURIComponent(email)}`;
  // The job that opens the access also saves the buyer's name, and it may finish after the confirmation is sent.
  await expect(async () => {
    await page.goto(agreed);
    await expect(page.getByRole('link', { name: 'Zoja Zgodna', exact: true })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });

  // Withdrawn as easily as it was given.
  await signInWithLink(buyer, request, area, email);
  await buyer.goto(`${area}/learn/account`);
  await hydrated(news);
  await expect(news).toBeChecked();
  await news.click();
  await expect(buyer.getByRole('status').filter({ hasText: 'Zgoda wycofana.' })).toBeVisible();
  await expectAccessible(buyer, 'student account with the consent');
  await buyer.reload();
  await expect(news).not.toBeChecked();
  await page.goto(agreed);
  await expect(page.locator('strong', { hasText: `Brak wyników dla „${email}”` })).toBeVisible();

  // The form of a built page (ADR 0044) accepts the same documents, and asks again when they change meanwhile.
  const freebie = `Materiał ze zgodami ${run}`;
  await fileProduct(page, freebie, '0');
  await page.goto('/admin/pages');
  const create = page.getByRole('button', { name: '+ Nowa strona' }).first();
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(`Zapis ${run}`);
  await dialog.getByRole('radio', { name: /^Zapis na darmowy materiał/ }).click();
  await dialog.getByRole('combobox', { name: 'Kurs lub produkt' }).selectOption({ label: freebie });
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await page.getByRole('button', { name: 'Opublikuj', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Opublikowana' })).toBeVisible();

  const visitor = await newBrowser(browser, baseURL);
  await visitor.goto(`${area}/zapis-${run}`);
  const send = visitor.getByRole('button', { name: 'Odbierz' });
  await hydrated(send);
  await visitor.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Zenon Zapisany');
  await visitor.getByRole('textbox', { name: 'E-mail' }).fill(`zapis-${run}@example.com`);
  await send.click();
  const agree = visitor.getByRole('checkbox', { name: /^Akceptuję regulamin/ });
  await expect(agree).toHaveAccessibleDescription('Zaznacz, aby przejść dalej.');
  await expect(agree).toBeFocused();
  await agree.click();
  await expectAccessible(visitor, 'sign-up page with documents');

  await page.goto('/admin/settings/legal');
  await hydrated(save);
  await terms.fill('https://example.com/nowy-regulamin');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await send.click();
  await expect(
    visitor.getByRole('alert').filter({ hasText: 'Sprzedawca zmienił dokumenty.' }),
  ).toBeVisible();
  await expect(agree).not.toBeChecked();
  await expect(visitor.getByRole('link', { name: /^regulamin/ })).toHaveAttribute(
    'href',
    'https://example.com/nowy-regulamin',
  );
  await agree.click();
  await send.click();
  await expect(visitor.getByText('Sprawdź skrzynkę', { exact: true })).toBeVisible();
  await visitor.context().close();
  await buyer.context().close();
});

/** Opens "Moje konto" once it reacts to input. */
async function openAccount(page: Page): Promise<void> {
  await page.goto('/admin/account');
  await hydrated(page.getByRole('button', { name: /^(Zapisz zmiany|Save changes)$/ }));
}

const saveAccount = (page: Page) =>
  page.getByRole('button', { name: /^(Zapisz zmiany|Save changes)$/ }).click();
const status = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

test('the owner changes the name, the panel language and the password', async ({
  page,
  baseURL,
}) => {
  await signInAsOwner(page, baseURL);
  await openAccount(page);
  await expect(heading(page)).toHaveText('Moje konto');

  const name = page.getByRole('textbox', { name: 'Imię i nazwisko' });
  await name.fill('');
  await saveAccount(page);
  await expect(name).toBeFocused();
  await expect(alerts(page)).toHaveCount(0);
  await expect(name).toHaveAccessibleDescription('To pole jest wymagane.');
  await name.fill('Ewa Nowak');
  await page.getByRole('combobox', { name: 'Język panelu' }).selectOption('en');
  await saveAccount(page);

  // The panel language belongs to the user and wins over the browser's (pl-PL here).
  await expect(heading(page)).toHaveText('My account');
  await expect(status(page, 'Changes saved')).toBeVisible();
  await expect(page.getByRole('link', { name: /Ewa Nowak/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Panel language' }).selectOption('pl');
  await saveAccount(page);
  await expect(heading(page)).toHaveText('Moje konto');

  // A wrong current password is marked on its field; the right one changes it.
  const current = page.getByLabel('Obecne hasło');
  await current.fill('Wrong horse 42');
  await page.getByRole('textbox', { name: 'Nowe hasło', exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Powtórz nowe hasło').fill(NEW_PASSWORD);
  await saveAccount(page);
  await expect(current).toHaveAccessibleDescription(
    'Wymagane tylko przy zmianie hasła. Nieprawidłowe hasło.',
  );
  await expect(current).toBeFocused();
  await current.fill(owner.password);
  await saveAccount(page);
  await expect(status(page, 'Hasło zmienione. Wylogowaliśmy inne urządzenia.')).toBeVisible();
  await expect(current).toHaveValue('');
  owner.password = NEW_PASSWORD;
  await expectAccessible(page, 'account after saving');
});

test('the owner sees the other device and signs it out', async ({ page, baseURL, playwright }) => {
  await signInAsOwner(page, baseURL);
  const phone = await playwright.request.newContext({
    baseURL,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const signedIn = await phone.post('/api/auth/sign-in/email', {
    data: owner,
    headers: { origin: baseURL ?? '', 'x-forwarded-for': clientIp() },
  });
  expect(signedIn.status(), await signedIn.text()).toBe(200);

  await openAccount(page);
  const sessions = page.getByRole('region', { name: 'Aktywne sesje' });
  await expect(sessions.getByRole('row').filter({ hasText: 'Safari · iOS' })).toHaveCount(1);
  await expect(sessions.getByRole('row').filter({ hasText: '(to urządzenie)' })).toHaveCount(1);
  await sessions.getByRole('button', { name: 'Wyloguj inne urządzenia' }).click();

  await expect(status(page, 'Wylogowaliśmy inne urządzenia.')).toBeVisible();
  await expect(sessions.getByRole('row').filter({ hasText: 'Safari · iOS' })).toHaveCount(0);
  const phoneSession = await phone.get('/api/auth/get-session');
  expect(await phoneSession.json()).toBeNull();
  await phone.dispose();
});

test('the owner changes the sign-in address once the new one confirms it', async ({
  page,
  baseURL,
}) => {
  await signInAsOwner(page, baseURL);
  const newEmail = `owner-${randomUUID()}@example.com`;
  await openAccount(page);
  const email = page.getByRole('textbox', { name: 'E-mail logowania' });
  await email.fill(newEmail);
  await saveAccount(page);

  await expect(
    status(page, `Wysłaliśmy link na ${newEmail}. Adres zmieni się po jego kliknięciu.`),
  ).toBeVisible();
  await expect(email).toHaveValue(owner.email);
  // The current address hears about it too.
  await emailedSubject(
    page.request,
    owner.email,
    /^(Zmiana adresu e-mail konta|Your account's email address is changing)$/,
  );
  await page.goto(await emailedLink(page.request, newEmail, /\/api\/auth\/verify-email\?/));

  await expect(page).toHaveURL(/\/admin\/account(\?email=changed)?$/);
  await expect(status(page, 'Adres e-mail zmieniony.')).toBeVisible();
  await expect(email).toHaveValue(newEmail);
  owner.email = newEmail;
});

test('the owner turns on two-step verification and signs in with a code or a backup code', async ({
  page,
  baseURL,
}) => {
  await signInAsOwner(page, baseURL);
  await openAccount(page);
  const twoFactor = page.getByRole('region', { name: 'Weryfikacja dwuetapowa' });
  await twoFactor.getByRole('button', { name: 'Włącz' }).click();

  // The password first.
  const password = twoFactor.getByLabel('Hasło');
  await expect(password).toBeFocused();
  await password.fill('Wrong horse 42');
  await twoFactor.getByRole('button', { name: 'Dalej' }).click();
  await expect(password).toHaveAccessibleDescription(
    'Potwierdź zmianę hasłem. Nieprawidłowe hasło.',
  );
  await password.fill(owner.password);
  await twoFactor.getByRole('button', { name: 'Dalej' }).click();

  // Then the QR code (or the key) and one code from the app.
  await expect(
    twoFactor.getByRole('img', { name: 'Kod QR do aplikacji uwierzytelniającej' }),
  ).toBeVisible();
  const secret = ((await twoFactor.getByText(/^Klucz: /).textContent()) ?? '').replace(
    'Klucz: ',
    '',
  );
  const code = twoFactor.getByLabel('Kod z aplikacji');
  await code.fill('12345');
  await twoFactor.getByRole('button', { name: 'Potwierdź' }).click();
  await expect(code).toHaveAccessibleDescription(
    '6 cyfr. Nieprawidłowy kod. Sprawdź czas w telefonie i spróbuj ponownie.',
  );
  await expectAccessible(page, 'two-factor setup');
  await code.fill(totpCode(secret));
  await twoFactor.getByRole('button', { name: 'Potwierdź' }).click();

  // The backup codes are shown once.
  const backupList = twoFactor.getByRole('list', { name: 'Kody zapasowe' }).getByRole('listitem');
  await expect(backupList).toHaveCount(10);
  await expect(twoFactor.getByRole('heading', { name: 'Kody zapasowe' })).toBeFocused();
  const backupCodes = await backupList.allTextContents();
  await twoFactor.getByRole('button', { name: 'Zapisałem kody' }).click();
  await expect(twoFactor.getByText('Włączona', { exact: true })).toBeVisible();

  // Signing in now asks for a code after the password.
  await page.getByRole('button', { name: 'Wyloguj', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signInOnScreen(page);
  await expect(page).toHaveURL(/\/login\/two-factor\?callbackURL=%2Fadmin$/);
  await expect(heading(page)).toHaveText('Weryfikacja dwuetapowa');
  await hydrated(page.getByRole('button', { name: 'Zweryfikuj' }));
  const loginCode = page.getByRole('textbox', { name: 'Kod z aplikacji' });
  await loginCode.fill('12345');
  await page.getByRole('button', { name: 'Zweryfikuj' }).click();
  await expect(loginCode).toHaveAccessibleDescription(
    'Nieprawidłowy kod. Sprawdź czas w telefonie i spróbuj ponownie.',
  );
  await expectAccessible(page, 'two-factor sign-in');
  await loginCode.fill(totpCode(secret));
  await page.getByRole('button', { name: 'Zweryfikuj' }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // A backup code instead of the app.
  await openAccount(page);
  await page.getByRole('button', { name: 'Wyloguj', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signInOnScreen(page);
  await expect(page).toHaveURL(/\/login\/two-factor/);
  await hydrated(page.getByRole('button', { name: 'Użyj kodu zapasowego' }));
  await page.getByRole('button', { name: 'Użyj kodu zapasowego' }).click();
  const backupCode = page.getByRole('textbox', { name: 'Kod zapasowy' });
  await expect(backupCode).toBeFocused();
  await backupCode.fill(backupCodes[0] ?? '');
  await page.getByRole('button', { name: 'Zweryfikuj' }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // Turning it off takes the password again.
  await openAccount(page);
  await twoFactor.getByRole('button', { name: 'Wyłącz' }).click();
  await twoFactor.getByLabel('Hasło').fill(owner.password);
  await twoFactor.getByRole('button', { name: 'Wyłącz' }).click();
  await expect(status(page, 'Weryfikacja dwuetapowa wyłączona.')).toBeVisible();
  await expect(twoFactor.getByText('Wyłączona', { exact: true })).toBeVisible();
});

test('the owner schedules the deletion, which closes the panel until it is cancelled', async ({
  page,
  baseURL,
  request,
}) => {
  await signInAsOwner(page, baseURL);
  await page.goto('/admin/settings/data');
  const deletion = page.getByRole('region', { name: 'Usuń konto' });
  await hydrated(deletion.getByRole('checkbox', { name: 'Chcę usunąć konto' }));
  await deletion.getByRole('checkbox', { name: 'Chcę usunąć konto' }).click();
  await deletion
    .getByRole('textbox', { name: /^Wpisz nazwę platformy:/ })
    .fill(` ${PLATFORM.name} `);
  await deletion.getByRole('checkbox', { name: /^Rozumiem, że po 30 dniach/ }).click();
  await deletion.getByRole('button', { name: 'Zleć usunięcie konta' }).click();

  await expect(alertBox(page)).toContainText(
    /^Konto i platforma zostaną usunięte \d{1,2} [a-ząćęłńóśźż]+ \d{4}/,
  );
  await expect(deletion).toHaveCount(0);
  await expectAccessible(page, 'deletion scheduled');
  // The worker tells the owner at once, so a request from a hijacked session does not go unnoticed (ADR 0017).
  await emailedSubject(
    request,
    owner.email,
    new RegExp(`^Zlecono usunięcie platformy ${PLATFORM.name}$`),
  );

  // The platform's student area is closed too (ADR 0015, 0028): its own address, `<address>.localhost:<port>`.
  const studentArea = `http://${PLATFORM.address}.${new URL(baseURL ?? '').host}`;
  await page.goto(`${studentArea}/learn/login`);
  await expect(heading(page)).toHaveText('Platforma jest niedostępna');
  await expect(page.getByRole('button', { name: 'Wyślij link do logowania' })).toHaveCount(0);
  await expectAccessible(page, 'closed student area');
  // The link in an email still takes people off it (ADR 0054), or they would get more once the deletion is cancelled.
  await page.goto(`${studentArea}/learn/unsubscribe?notice=${randomUUID()}`);
  await expect(heading(page)).toHaveText('Rezygnacja z nowości i ofert');
  await expect(page.getByText(/^Ten link nie działa/)).toBeVisible();

  // Until then the panel only offers the export, the cancellation and the account.
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/settings\/data$/);
  await page.goto('/admin/search?q=kurs');
  await expect(page).toHaveURL(/\/admin\/settings\/data$/);
  await page.goto('/admin/account');
  await expect(heading(page)).toHaveText('Moje konto');
  await page.goto('/admin/settings/data');
  await hydrated(page.getByRole('button', { name: 'Pobierz dane (JSON)' }));
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz dane (JSON)' }).click();
  const exported = JSON.parse(await readFile((await (await downloading).path()) ?? '', 'utf8')) as {
    account: { email: string };
    platform: { name: string; profile: { deletionDueAt: string } };
  };
  expect(exported.account.email).toBe(owner.email);
  expect(exported.platform.name).toBe(PLATFORM.name);
  expect(exported.platform.profile.deletionDueAt).toBeTruthy();

  await page.getByRole('button', { name: 'Anuluj usunięcie' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(heading(page)).toHaveText('Dzień dobry, Ewa');
  await emailedSubject(
    request,
    owner.email,
    new RegExp(`^Anulowano usunięcie platformy ${PLATFORM.name}$`),
  );
  await page.goto(`${studentArea}/learn/login`);
  await expect(heading(page)).toHaveText('Zaloguj się');
});
