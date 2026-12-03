import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { clientIp, emailedLink } from '../support';

// PLAN item 1.6a: the onboarding wizard (mockups Onboarding1–8) on an empty installation: a second server with its
// own database, because the open-source app allows one platform per installation (ADR 0014). The tests share that
// installation, so they run in order.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const PASSWORD = 'Correct horse 42';
const PLATFORM = { name: 'Akademia Testowa', address: 'akademia-testowa' };

/** Signs up, confirms the email and signs in through the auth API, in the page's browser context. */
async function newCreator(page: Page, baseURL: string, name: string): Promise<void> {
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
}

/** No WCAG 2.2 AA violations in light and in dark mode. */
async function expectAccessible(page: Page, label: string): Promise<void> {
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

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const steps = (page: Page) => page.getByRole('navigation', { name: 'Kroki konfiguracji' });
/** The error summary; Next.js keeps its own (empty) route announcer with the same role. */
const summary = (page: Page) =>
  page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'));

test('a new creator sets up the platform with skips, and the dashboard lists what is left', async ({
  page,
  baseURL,
}) => {
  const host = new URL(baseURL ?? '').host;
  await newCreator(page, baseURL ?? '', 'Ewa Testowa');

  // Without a platform the panel sends the creator to the wizard.
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(page).toHaveTitle('Konfiguracja platformy · OpenEduro');
  await expect(heading(page)).toHaveText('O Tobie');
  await expect(page.getByText('Krok 1 z 5')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Postęp konfiguracji' })).toBeVisible();
  await expectAccessible(page, 'about');

  // "O Tobie": "Inne" needs a description and at least one offer must stay ticked.
  await page.getByRole('radio', { name: 'Inne', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Kursy online' }).click();
  await page.getByRole('checkbox', { name: 'Konsultacje 1:1' }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();
  await expect(summary(page)).toContainText('Popraw 2 pola, aby przejść dalej.');
  await expect(summary(page)).toBeFocused();
  await expect(
    page.getByRole('textbox', { name: 'Napisz, czym się zajmujesz' }),
  ).toHaveAccessibleDescription('To pole jest wymagane.');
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
  await expect(summary(page)).toContainText('Popraw 2 pola, aby przejść dalej.');
  const name = page.getByRole('textbox', { name: 'Nazwa platformy' });
  const address = page.getByRole('textbox', { name: 'Adres platformy' });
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
  await expectAccessible(page, 'brand');
  await page.getByRole('button', { name: 'Dalej' }).click();

  // Leaving and coming back resumes at the next required step, with the saved answers.
  await expect(heading(page)).toHaveText('Język i waluta');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(heading(page)).toHaveText('Język i waluta');
  await page.getByRole('button', { name: 'Wstecz' }).click();
  await expect(color).toHaveValue('#0F766E');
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
  await expect(page.getByText('Krok 5 z 5')).toBeVisible();
  await page.getByRole('radio', { name: 'Osoba prywatna (działalność nierejestrowana)' }).click();
  await expect(page.getByRole('textbox', { name: 'NIP' })).toHaveCount(0);
  await expect(page.getByText(/^Działalność nierejestrowana:/)).toBeVisible();
  await expectAccessible(page, 'invoice');
  await page.getByRole('button', { name: 'Pomiń na razie' }).click();

  // "Gotowe" lists what was skipped.
  await expect(heading(page)).toHaveText('Gotowe');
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
  await expect(setup.getByRole('heading', { level: 2 })).toHaveText('Dokończ konfigurację · 1 z 2');
  await expect(setup.getByRole('link', { name: /Ustaw kolor marki/ })).toHaveCount(0);
  const invoiceTask = setup.getByRole('link', { name: /Dodaj dane do faktur/ });
  await expect(invoiceTask).toHaveAttribute('href', '/admin/onboarding?step=invoice');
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

  // A finished setup does not show the wizard again.
  await page.goto('/admin/onboarding');
  await expect(page).toHaveURL(/\/admin$/);
});

test('a second creator cannot create another platform on this installation', async ({
  page,
  baseURL,
}) => {
  await newCreator(page, baseURL ?? '', 'Olga Druga');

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

  await page.getByRole('button', { name: 'Wyloguj' }).click();
  await expect(page).toHaveURL(/\/login$/);
});
