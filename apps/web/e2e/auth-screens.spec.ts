import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ANNA, clientIp, emailedLink, signInAsAnna } from './support';

// PLAN item 1.2b: the Login, Register, ForgotPassword and NewPassword screens, driven through the browser with
// real emails caught by Mailpit.
test.use({ locale: 'pl-PL' });

const PASSWORD = 'Correct horse 42';
const NEW_PASSWORD = 'Brand new secret 7';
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

async function register(page: Page, email: string): Promise<void> {
  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ewa Testowa');
  await page.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await page.getByLabel(/^Hasło/).fill(PASSWORD);
  await page.getByLabel(/^Powtórz hasło/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Konto utworzone. Wysłaliśmy link potwierdzający na podany e-mail.',
  );
  // The focus moves to the confirmation, so a screen reader reads it out.
  await expect(page.getByRole('status')).toBeFocused();
}

/** Submits the login form and waits for the server's answer, so repeated attempts never overlap. */
async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await page.getByLabel(/^Hasło/).fill(password);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/api/auth/sign-in/email')),
    page.getByRole('button', { name: 'Zaloguj się' }).click(),
  ]);
}

const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((cookie) => cookie.name.endsWith('session_token'));

test('signs up, confirms the email, signs in and sets a new password, all through the screens', async ({
  page,
  request,
}) => {
  const email = newEmail();
  await register(page, email);

  await page.goto(await emailedLink(request, email, /\/api\/auth\/verify-email\?/));
  await expect(page).toHaveURL(/\/login\?verified=1$/);
  await expect(page.getByRole('status')).toHaveText('E-mail potwierdzony. Możesz się zalogować.');
  await signIn(page, email, PASSWORD);
  // Signed in. This installation already has a platform (Akademia Anny) and the open-source app allows one, so the
  // panel sends a new creator to onboarding, which says so (ADR 0014; the wizard itself is in fresh-install/).
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Ta instalacja ma już platformę' }),
  ).toBeVisible();
  // "Zapamiętaj mnie" was left unticked: the session ends with the browser.
  expect((await sessionCookie(page))?.expires).toBe(-1);

  await page.goto('/forgot-password');
  await page.getByRole('textbox', { name: 'E-mail konta' }).fill(email);
  await page.getByRole('button', { name: 'Wyślij link' }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Jeśli konto z tym adresem istnieje, wysłaliśmy link do ustawienia nowego hasła. Link jest ważny 60 minut.',
  );
  await expect(page.getByRole('status')).toBeFocused();
  const resetLink = await emailedLink(request, email, /\/api\/auth\/reset-password\//);
  await page.goto(resetLink);
  await expect(page).toHaveURL(/\/new-password\?token=/);
  await page.getByLabel(/^Nowe hasło/).fill(NEW_PASSWORD);
  await page.getByLabel(/^Powtórz nowe hasło/).fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Ustaw hasło' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Hasło zmienione. Wylogowaliśmy Cię z innych urządzeń.',
  );
  await expect(page.getByRole('status')).toBeFocused();

  // The reset ended every session, so the login page shows instead of the panel.
  await page.getByRole('link', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, email, NEW_PASSWORD);
  await expect(page).toHaveURL(/\/admin\/onboarding$/);

  // A reset link works once.
  await page.goto(resetLink);
  await expect(alertBox(page)).toContainText(
    'Link wygasł albo został już użyty. Linki są ważne 60 minut.',
  );
  await page.getByRole('link', { name: 'Wyślij nowy link' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

test("shows the mockup's field errors after the first submit and focuses the first one", async ({
  page,
}) => {
  await page.goto('/register');
  await page.getByRole('button', { name: 'Załóż konto' }).click();

  const name = page.getByRole('textbox', { name: 'Imię i nazwisko' });
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(page.getByText('To pole jest wymagane.')).toHaveCount(4);

  await name.fill('Ewa');
  await expect(page.getByText('3/80')).toBeVisible();
  const email = page.getByRole('textbox', { name: 'E-mail' });
  await email.fill('ewa@domena');
  await expect(email).toHaveAccessibleDescription(
    'Wpisz poprawny adres e-mail, np. anna@domena.pl.',
  );
  const password = page.getByLabel(/^Hasło/);
  await password.fill('abc12');
  await expect(password).toHaveAccessibleDescription('Minimum 10 znaków.');
  await password.fill('onlyletters');
  await expect(password).toHaveAccessibleDescription(
    'Hasło musi zawierać co najmniej jedną literę i jedną cyfrę.',
  );
  await password.fill('Abcdefghi1');
  await expect(password).toHaveAccessibleDescription('Min. 10 znaków, w tym litera i cyfra.');
  // As in the mockup Register, the hint sits under the field.
  const [field, hint] = await Promise.all([
    password.boundingBox(),
    page.getByText('Min. 10 znaków, w tym litera i cyfra.').boundingBox(),
  ]);
  expect(field && hint && hint.y >= field.y + field.height).toBe(true);
  await expect(page.getByText('Siła: dobre')).toBeVisible();
  const repeat = page.getByLabel(/^Powtórz hasło/);
  await repeat.fill('Abcdefghi2');
  await expect(repeat).toHaveAccessibleDescription('Hasła nie są takie same.');
});

test('tells that an account with this address already exists', async ({ page }) => {
  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Anna Druga');
  await page.getByRole('textbox', { name: 'E-mail' }).fill(ANNA.email);
  await page.getByLabel(/^Hasło/).fill(PASSWORD);
  await page.getByLabel(/^Powtórz hasło/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Załóż konto' }).click();

  const email = page.getByRole('textbox', { name: 'E-mail' });
  await expect(email).toHaveAccessibleDescription(
    'Konto z tym adresem już istnieje. Zaloguj się lub zresetuj hasło.',
  );
  await expect(email).toBeFocused();
});

test('refuses a wrong password and pauses sign-in after 5 failed attempts', async ({ page }) => {
  await page.goto('/login');

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await signIn(page, ANNA.email, `Wrong password ${attempt}`);
    await expect(alertBox(page)).toHaveText(
      'Nieprawidłowy e-mail lub hasło. Po 5 nieudanych próbach logowanie zostanie wstrzymane na 15 minut.',
    );
  }
  await signIn(page, ANNA.email, ANNA.password);

  await expect(alertBox(page)).toHaveText(/^Zbyt wiele prób\. Spróbuj ponownie za 1[45] minut\.$/);
  await expect(page).toHaveURL(/\/login$/);
});

test('asks to confirm the email first and says a new link is on its way', async ({ page }) => {
  const email = newEmail();
  await register(page, email);
  await page.goto('/login');

  await signIn(page, email, PASSWORD);

  await expect(alertBox(page)).toHaveText(
    'Najpierw potwierdź adres e-mail. Wysłaliśmy nowy link potwierdzający.',
  );
});

test('brings the user back to the panel page they asked for', async ({ page }) => {
  await page.goto('/admin/products');
  await expect(page).toHaveURL(/\/login\?callbackURL=%2Fadmin%2Fproducts$/);

  await signIn(page, ANNA.email, ANNA.password);

  await expect(page).toHaveURL(/\/admin\/products$/);
});

test('never sends the user to another site after signing in', async ({ page }) => {
  await page.goto(`/login?callbackURL=${encodeURIComponent('https://evil.example/admin')}`);

  await signIn(page, ANNA.email, ANNA.password);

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
  for (const path of ['/login', '/register']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kontynuuj z Google' })).toHaveCount(
      GOOGLE_CONFIGURED ? 1 : 0,
    );
  }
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
  ['/register', 'Załóż konto twórcy'],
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

    await page.goto('/register');
    await page.getByRole('button', { name: 'Załóż konto' }).click();
    await expect(page.getByText('To pole jest wymagane.').first()).toBeVisible();
    expect(
      (await axe(page)).violations.map((v) => v.id),
      'register errors',
    ).toEqual([]);
  });
}
