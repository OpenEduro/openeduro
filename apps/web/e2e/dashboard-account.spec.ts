import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { alertBox, ANNA, expectAccessible, hydrated, signInAsAnna } from './support';

// PLAN item 1.7 on the demo platform: the dashboard, the search, the account screen and "Dane i RODO". Anna's
// account is shared by other specs, so nothing here changes it (cookies of this browser aside); the changes run on
// a fresh installation (e2e/fresh-install/onboarding.spec.ts).
test.use({ locale: 'pl-PL' });

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const topbarSearch = (page: Page) =>
  page.getByRole('search').getByRole('searchbox', { name: 'Szukaj' });

test('the dashboard shows the date, the platform, the KPIs and the lists', async ({ page }) => {
  await page.goto('/admin');

  await expect(heading(page)).toHaveText('Dzień dobry, Anna');
  await expect(
    page.getByText(/^[A-ZŚŻŹĆŁ][a-ząćęłńóśźż]+, \d{1,2} [a-ząćęłńóśźż]+ · Akademia Anny$/),
  ).toBeVisible();
  const kpis = page.getByRole('region', { name: 'Wskaźniki' });
  await expect(kpis.getByRole('term')).toHaveText([
    'Przychód · 30 dni',
    'Zamówienia · 30 dni',
    'Aktywni kursanci',
    'Średnie ukończenie',
  ]);
  await expect(kpis.getByRole('definition')).toHaveText([/^0,00\s(zł|€)$/, '0', '0', '—']);
  // "Twoje kursy" depends on the courses other specs create: e2e/courses.spec.ts and e2e/fresh-install check it.
  const orders = page.getByRole('region', { name: 'Ostatnie zamówienia' });
  await expect(orders.getByRole('heading', { level: 3 })).toHaveText('Jeszcze nie ma sprzedaży');
  await expect(orders.getByRole('link')).toHaveCount(0);
  // Homework that e2e/assignments.spec.ts hands in at the same time may wait here.
  const toDo = page.getByRole('region', { name: 'Do zrobienia' });
  await expect(
    toDo
      .getByRole('heading', { level: 3, name: 'Nic do zrobienia' })
      .or(toDo.getByRole('link', { name: /do oceny/ }).first()),
  ).toBeVisible();
  await expectAccessible(page, 'dashboard');
});

test('"/" jumps to the search, which lands on the results page', async ({ page }) => {
  await page.goto('/admin');
  await hydrated(topbarSearch(page));

  await page.keyboard.press('/');
  await expect(topbarSearch(page)).toBeFocused();
  // In a field "/" is just a character.
  await page.keyboard.type('nieznana/');
  await expect(topbarSearch(page)).toHaveValue('nieznana/');
  await topbarSearch(page).fill('nieznana');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/admin\/search\?q=nieznana$/);
  await expect(page).toHaveTitle('Wyszukiwanie · OpenEduro');
  await expect(heading(page)).toHaveText('Wyniki dla „nieznana”');
  await expect(page.getByRole('heading', { level: 2, name: 'Brak wyników' })).toBeVisible();
  await expect(topbarSearch(page)).toHaveValue('nieznana');
  await expectAccessible(page, 'search without results');

  await page.goto('/admin/search');
  await expect(heading(page)).toHaveText('Wyszukiwanie');
  await expect(page.getByRole('heading', { level: 2, name: 'Wpisz, czego szukasz' })).toBeVisible();
});

test('the account screen shows the profile, two-step verification and this session', async ({
  page,
}) => {
  await page.goto('/admin');
  await page.getByRole('link', { name: /Anna Kowalska/ }).click();

  await expect(page).toHaveURL(/\/admin\/account$/);
  await expect(page).toHaveTitle('Moje konto · OpenEduro');
  await expect(heading(page)).toHaveText('Moje konto');
  const name = page.getByRole('textbox', { name: 'Imię i nazwisko' });
  await expect(name).toHaveValue('Anna Kowalska');
  await expect(page.getByText(/^13\/\d+$/)).toBeVisible();
  const email = page.getByRole('textbox', { name: 'E-mail logowania' });
  await expect(email).toHaveValue(ANNA.email);
  await expect(email).toHaveAccessibleDescription(
    'Po zmianie wyślemy link potwierdzający na nowy adres.',
  );
  await expect(page.getByRole('combobox', { name: 'Język panelu' })).toHaveValue('pl');
  await expect(page.getByRole('combobox', { name: 'Motyw' })).toHaveValue('system');
  const twoFactor = page.getByRole('region', { name: 'Weryfikacja dwuetapowa' });
  await expect(twoFactor.getByText('Wyłączona', { exact: true })).toBeVisible();
  const sessions = page.getByRole('region', { name: 'Aktywne sesje' });
  await expect(sessions.getByRole('row').filter({ hasText: '(to urządzenie)' })).toHaveCount(1);
  await expectAccessible(page, 'account');

  // The password section only counts once a new password is typed; then all three fields do.
  await hydrated(page.getByRole('button', { name: 'Zapisz zmiany' }));
  await page.getByRole('textbox', { name: 'Nowe hasło', exact: true }).fill('abc');
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  // No summary above the form: the first invalid field takes the focus and is scrolled into view.
  await expect(page.getByLabel('Obecne hasło')).toBeFocused();
  await expect(page.getByLabel('Obecne hasło')).toBeInViewport();
  await expect(alertBox(page)).toHaveCount(0);
  await expect(page.getByLabel('Obecne hasło')).toHaveAccessibleDescription(
    'Wymagane tylko przy zmianie hasła. To pole jest wymagane.',
  );
  await expectAccessible(page, 'account with errors');
  await page.getByRole('button', { name: 'Anuluj' }).click();
  await expect(alertBox(page)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Nowe hasło', exact: true })).toHaveValue('');
});

test('the theme and the "/" shortcut are kept for this browser', async ({ page }) => {
  await page.goto('/admin/account');
  await hydrated(page.getByRole('button', { name: 'Zapisz zmiany' }));
  await page.getByRole('combobox', { name: 'Motyw' }).selectOption('dark');
  await page.getByRole('checkbox', { name: /Skrót klawiszowy „\/”/ }).click();
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Zapisano zmiany' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await page.goto('/admin');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await hydrated(topbarSearch(page));
  await page.keyboard.press('/');
  await expect(topbarSearch(page)).not.toBeFocused();
});

test('"Dane i RODO" exports the data and guards the deletion', async ({ page }) => {
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Ustawienia', exact: true }).click();

  await expect(page).toHaveURL(/\/admin\/settings\/data$/);
  await expect(page).toHaveTitle('Dane i RODO · OpenEduro');
  await expect(heading(page)).toHaveText('Ustawienia');
  const nav = page.getByRole('navigation', { name: 'Sekcje ustawień' });
  // The app's own sections come first; a build based on this app may add more after them (ADR 0052).
  const ownSections = [
    'Marka i wygląd',
    'Płatności i faktury',
    'Regulamin i zgody',
    'Integracje',
    'Wideo',
    'Dane i RODO',
  ];
  for (const [index, section] of ownSections.entries()) {
    await expect(nav.getByRole('link').nth(index)).toHaveText(section);
  }
  await expect(nav.getByRole('link', { name: 'Dane i RODO', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );

  await hydrated(page.getByRole('button', { name: 'Pobierz dane (JSON)' }));
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz dane (JSON)' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^openeduro-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(await readFile((await download.path()) ?? '', 'utf8')) as {
    format: string;
    account: { email: string };
    platform: { name: string; profile: { currency: string } };
  };
  expect(exported.format).toBe('openeduro-export');
  expect(exported.account.email).toBe(ANNA.email);
  expect(exported.platform.name).toBe('Akademia Anny');
  expect(exported.platform.profile.currency).toBeTruthy();

  // The form opens only on request and needs the exact name and the acknowledgement; Anna's platform stays.
  const deletion = page.getByRole('region', { name: 'Usuń konto' });
  await expect(deletion.getByRole('textbox')).toHaveCount(0);
  await deletion.getByRole('checkbox', { name: 'Chcę usunąć konto' }).click();
  await deletion.getByRole('button', { name: 'Zleć usunięcie konta' }).click();
  const confirmName = deletion.getByRole('textbox', {
    name: /^Wpisz nazwę platformy: Akademia Anny/,
  });
  await expect(confirmName).toBeFocused();
  await expect(alertBox(page)).toHaveCount(0);
  await confirmName.fill('Akademia');
  await expect(confirmName).toHaveAccessibleDescription('Wpisz dokładnie nazwę platformy.');
  await expect(
    deletion.getByRole('checkbox', { name: /^Rozumiem, że po 30 dniach/ }),
  ).toHaveAccessibleDescription('Potwierdź, że rozumiesz skutki.');
  await expectAccessible(page, 'data and privacy');
});
