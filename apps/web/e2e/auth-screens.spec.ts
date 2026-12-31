import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ANNA, clientIp, signInAsAnna, submitLogin } from './support';

// PLAN item 1.2b: the Login, ForgotPassword and NewPassword screens, and Register on an installation that has its
// platform (ADR 0047). Signing up needs one without a platform: fresh-install/sign-up.spec.ts.
test.use({ locale: 'pl-PL' });

const GOOGLE_CONFIGURED = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();

const newEmail = () => `e2e-${randomUUID()}@example.com`;

/** The page's message box; Next.js keeps its own (empty) route announcer with the same role. */
const alertBox = (page: Page) =>
  page.getByRole('alert').and(page.locator(':not(#__next-route-announcer__)'));

test.beforeEach(async ({ page }) => {
  // A client IP of its own per test: the sign-in limit (5 per 15 minutes per IP) must not couple tests or reruns.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': clientIp() });
});

const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((cookie) => cookie.name.endsWith('session_token'));

test('sign-up is closed on an installation that has its platform', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Zaloguj się' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Załóż konto' })).toHaveCount(0);

  await page.goto('/register');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Rejestracja jest zamknięta' }),
  ).toBeVisible();
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Kontynuuj z Google' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Wróć do logowania' }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Google sends a new person back here, without an account.
  await page.goto('/login?error=unable_to_create_user');
  await expect(alertBox(page)).toHaveText(
    'Z tym kontem Google nie jest połączone żadne konto, a rejestracja jest zamknięta.',
  );
});

test('refuses a wrong password and pauses sign-in after 5 failed attempts', async ({ page }) => {
  await page.goto('/login');

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await submitLogin(page, ANNA.email, `Wrong password ${attempt}`);
    await expect(alertBox(page)).toHaveText(
      'Nieprawidłowy e-mail lub hasło. Po 5 nieudanych próbach logowanie zostanie wstrzymane na 15 minut.',
    );
  }
  await submitLogin(page, ANNA.email, ANNA.password);

  await expect(alertBox(page)).toHaveText(/^Zbyt wiele prób\. Spróbuj ponownie za 1[45] minut\.$/);
  await expect(page).toHaveURL(/\/login$/);
});

test('brings the user back to the panel page they asked for', async ({ page }) => {
  await page.goto('/admin/products');
  await expect(page).toHaveURL(/\/login\?callbackURL=%2Fadmin%2Fproducts$/);

  await submitLogin(page, ANNA.email, ANNA.password);

  await expect(page).toHaveURL(/\/admin\/products$/);
});

test('never sends the user to another site after signing in', async ({ page }) => {
  await page.goto(`/login?callbackURL=${encodeURIComponent('https://evil.example/admin')}`);

  await submitLogin(page, ANNA.email, ANNA.password);

  await expect(page).toHaveURL(/\/admin$/);
});

test('sends a signed-in user from the login and register pages to the panel', async ({
  page,
  baseURL,
}) => {
  await signInAsAnna(page, baseURL);

  await page.goto('/login');
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto('/register');
  await expect(page).toHaveURL(/\/admin$/);

  // A verification link of another account still explains itself instead of silently opening the panel.
  await page.goto('/login?verified=1&error=INVALID_USER');
  await expect(page).toHaveURL(/\/login\?/);
  await expect(alertBox(page)).toHaveText(
    'Link potwierdzający wygasł albo jest nieprawidłowy. Zaloguj się, a wyślemy nowy.',
  );
});

test('answers the same whether or not the address has an account', async ({ page }) => {
  await page.goto('/forgot-password');
  const email = page.getByRole('textbox', { name: 'E-mail konta' });
  await expect(email).toHaveAccessibleDescription(
    'Z powodów bezpieczeństwa nie zdradzamy, czy konto istnieje.',
  );

  await email.fill(newEmail());
  for (let send = 1; send <= 2; send += 1) {
    await page.getByRole('button', { name: 'Wyślij link' }).click();

    await expect(page.getByRole('status')).toHaveText(
      'Jeśli konto z tym adresem istnieje, wysłaliśmy link do ustawienia nowego hasła. Link jest ważny 60 minut.',
    );
    // Each send moves the focus to the message again.
    await expect(page.getByRole('status')).toBeFocused();
  }
});

test('explains a bad verification link and a Google address that already has an account', async ({
  page,
}) => {
  await page.goto('/login?verified=1&error=TOKEN_EXPIRED');
  await expect(alertBox(page)).toHaveText(
    'Link potwierdzający wygasł albo jest nieprawidłowy. Zaloguj się, a wyślemy nowy.',
  );

  await page.goto('/login?error=account_not_linked');
  await expect(alertBox(page)).toHaveText(
    'Konto z tym adresem już istnieje. Zaloguj się e-mailem i hasłem.',
  );
});

test('offers "Kontynuuj z Google" only when Google is configured', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kontynuuj z Google' })).toHaveCount(
    GOOGLE_CONFIGURED ? 1 : 0,
  );
});

test('auth pages never leak their URL in the Referer header and cannot be framed', async ({
  page,
}) => {
  for (const path of ['/login', '/register', '/forgot-password', '/new-password?token=secret']) {
    const response = await page.goto(path);

    expect(response?.headers()['referrer-policy'], path).toBe('no-referrer');
    expect(response?.headers()['x-frame-options'], path).toBe('DENY');
  }
});

test('keyboard: signs in without a mouse and remembers the session when asked', async ({
  page,
}) => {
  await page.goto('/login');
  const email = page.getByRole('textbox', { name: 'E-mail' });
  const remember = page.getByRole('checkbox', { name: 'Zapamiętaj mnie' });

  await page.keyboard.press('Tab');
  await expect(email).toBeFocused();
  await page.keyboard.type(ANNA.email);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel(/^Hasło/)).toBeFocused();
  await page.keyboard.type(ANNA.password);
  await page.keyboard.press('Tab');
  await expect(remember).toBeFocused();
  await page.keyboard.press('Space');
  await expect(remember).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Nie pamiętasz hasła?' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zaloguj się' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/admin$/);
  expect((await sessionCookie(page))?.expires).toBeGreaterThan(Date.now() / 1000);
});

const SCREENS = [
  ['/login', 'Zaloguj się'],
  ['/register', 'Rejestracja jest zamknięta'],
  ['/forgot-password', 'Nie pamiętasz hasła?'],
  ['/new-password?token=any', 'Ustaw nowe hasło'],
  ['/new-password?error=INVALID_TOKEN', 'Ustaw nowe hasło'],
] as const;

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the auth screens have no accessibility violations in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });

    for (const [path, title] of SCREENS) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page).toHaveTitle(`${title} · OpenEduro`);
      expect(
        (await axe(page)).violations.map((v) => v.id),
        path,
      ).toEqual([]);
    }
  });
}
