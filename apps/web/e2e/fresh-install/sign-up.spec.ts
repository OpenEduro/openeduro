import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  alertBox,
  authClient,
  clientIp,
  emailedLink,
  expectAccessible,
  submitLogin,
} from '../support';

// PLAN items 1.2a and 1.2b: signing up, through the screens and the API, with real emails caught by Mailpit. Only an
// installation without a platform takes sign-ups (ADR 0047), so this file runs before onboarding.spec.ts creates one
// (`fresh-install-sign-up` in packages/config/playwright.js) and must not create one itself.
test.use({ locale: 'pl-PL' });

const PASSWORD = 'Correct horse 42';
const NEW_PASSWORD = 'Brand new secret 7';
const GOOGLE_CONFIGURED = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

const newEmail = () => `e2e-${randomUUID()}@example.com`;

test.beforeEach(async ({ page }) => {
  // A client IP of its own per test, so the sign-in and sign-up limits do not couple tests or reruns.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': clientIp() });
});

async function register(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Załóż konto' }).click();
  await expect(page).toHaveURL(/\/register$/);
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
  await submitLogin(page, email, PASSWORD);
  // Signed in, and without a platform the panel opens the wizard (onboarding.spec.ts).
  await expect(page).toHaveURL(/\/admin\/onboarding$/);
  await expect(page.getByRole('heading', { level: 1, name: 'O Tobie' })).toBeVisible();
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
  await submitLogin(page, email, NEW_PASSWORD);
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
  const taken = newEmail();
  await register(page, taken);

  await page.goto('/register');
  await page.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Anna Druga');
  await page.getByRole('textbox', { name: 'E-mail' }).fill(taken);
  await page.getByLabel(/^Hasło/).fill(PASSWORD);
  await page.getByLabel(/^Powtórz hasło/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Załóż konto' }).click();

  const email = page.getByRole('textbox', { name: 'E-mail' });
  await expect(email).toHaveAccessibleDescription(
    'Konto z tym adresem już istnieje. Zaloguj się lub zresetuj hasło.',
  );
  await expect(email).toBeFocused();
});

test('asks to confirm the email first and says a new link is on its way', async ({ page }) => {
  const email = newEmail();
  await register(page, email);
  await page.goto('/login');

  await submitLogin(page, email, PASSWORD);

  await expect(alertBox(page)).toHaveText(
    'Najpierw potwierdź adres e-mail. Wysłaliśmy nowy link potwierdzający.',
  );
});

test('the Register screen has no accessibility violations, also with errors', async ({ page }) => {
  await page.goto('/register');
  await expect(page.getByRole('heading', { level: 1, name: 'Załóż konto twórcy' })).toBeVisible();
  await expect(page).toHaveTitle('Załóż konto twórcy · OpenEduro');
  await expect(page.getByRole('button', { name: 'Kontynuuj z Google' })).toHaveCount(
    GOOGLE_CONFIGURED ? 1 : 0,
  );
  await expectAccessible(page, 'register');

  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await expect(page.getByText('To pole jest wymagane.').first()).toBeVisible();
  await expectAccessible(page, 'register errors');
});

test('sign up, verify the email, sign in, reset the password', async ({ request, baseURL }) => {
  const api = authClient(request, baseURL ?? '', clientIp());
  const email = `e2e-${randomUUID()}@example.com`;

  const signUp = await api.post('/sign-up/email', {
    name: 'Ewa Testowa',
    email,
    password: PASSWORD,
  });
  expect(signUp.status()).toBe(200);

  const beforeVerify = await api.post('/sign-in/email', { email, password: PASSWORD });
  expect(beforeVerify.status()).toBe(403);

  const verifyLink = await emailedLink(request, email, /\/api\/auth\/verify-email\?/);
  expect((await api.get(verifyLink)).status()).toBeLessThan(400);

  const signIn = await api.post('/sign-in/email', { email, password: PASSWORD });
  expect(signIn.status()).toBe(200);

  const forgot = await api.post('/request-password-reset', { email, redirectTo: '/new-password' });
  expect(forgot.status()).toBe(200);
  const resetLink = await emailedLink(request, email, /\/api\/auth\/reset-password\//);
  const redirect = await api.get(resetLink);
  const token = new URL(redirect.headers().location ?? '', baseURL).searchParams.get('token');
  expect(token).toBeTruthy();

  const newPassword = 'Brand new secret 7';
  expect((await api.post('/reset-password', { token, newPassword })).status()).toBe(200);
  expect((await api.post('/sign-in/email', { email, password: PASSWORD })).status()).toBe(401);
  expect((await api.post('/sign-in/email', { email, password: newPassword })).status()).toBe(200);
});
