import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { hydrated, signInAsAnna } from './support';

// PLAN item 1.5c: the creator shell (mockup `Main`), signed in as the demo creator.
test.use({ locale: 'pl-PL' });

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();

const mainMenu = (page: Page) => page.getByRole('navigation', { name: 'Menu główne' });

test('sends visitors without a session to the login page, keeping where they were going', async ({
  page,
}) => {
  await page.goto('/admin/courses?status=draft');

  await expect(page).toHaveURL(/\/login\?callbackURL=%2Fadmin%2Fcourses%3Fstatus%3Ddraft$/);
});

test("keeps Next.js's internal _rsc parameter out of the login callback", async ({ page }) => {
  await page.goto('/admin/courses?status=draft&_rsc=1a2b3');

  await expect(page).toHaveURL(/\/login\?callbackURL=%2Fadmin%2Fcourses%3Fstatus%3Ddraft$/);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the shell has no accessibility violations in ${colorScheme} mode`, async ({
    page,
    baseURL,
  }) => {
    await page.emulateMedia({ colorScheme });
    await signInAsAnna(page, baseURL);
    await page.goto('/admin');

    await expect(page.getByRole('heading', { level: 1, name: 'Dzień dobry, Anna' })).toBeVisible();
    await expect(page).toHaveTitle('Pulpit · OpenEduro');
    expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  });
}

test('keyboard: skip link first, then the topbar, then the menu', async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');
  const order = [
    page.getByRole('link', { name: 'Przejdź do treści' }),
    page.getByRole('link', { name: 'OpenEduro' }),
    page.getByRole('searchbox', { name: 'Szukaj' }),
    page.getByRole('link', { name: 'Pomoc' }),
    page.getByRole('link', { name: 'Moje konto: Anna Kowalska' }),
    mainMenu(page).getByRole('link', { name: 'Utwórz' }),
    mainMenu(page).getByRole('link', { name: 'Pulpit' }),
  ];

  for (const element of order) {
    await page.keyboard.press('Tab');
    await expect(element).toBeFocused();
  }
  await expect(mainMenu(page).getByRole('link', { name: 'Pulpit' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('link', { name: 'Moje konto: Anna Kowalska' })).toHaveAttribute(
    'href',
    '/admin/account',
  );
  await page.getByRole('link', { name: 'Przejdź do treści' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

for (const [screen, viewport] of [
  ['wide', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`the menu lists the app's own items first, settings last of them, on a ${screen} screen`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize(viewport);
    await signInAsAnna(page, baseURL);
    await page.goto('/admin');
    if (screen === 'phone') {
      const open = page.getByRole('button', { name: 'Menu' });
      await hydrated(open);
      await open.click();
    }

    // A build based on this app may add a block after these (ADR 0052).
    const ownItems = [
      'Utwórz',
      'Pulpit',
      'Produkty',
      'Społeczności',
      'Zamówienia',
      'Raty',
      'Kupony',
      'Kursanci',
      'Rezerwacje',
      'Strony',
      'Lejki',
      'Ustawienia',
    ];
    for (const [index, item] of ownItems.entries()) {
      await expect(mainMenu(page).getByRole('link').nth(index)).toHaveText(item);
    }
  });
}

test('menu links navigate inside the shell; unbuilt sections show the 404 page there', async ({
  page,
  baseURL,
}) => {
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');
  await page.evaluate(() => {
    (window as { sameDocument?: boolean }).sameDocument = true;
  });

  // Courses and products exist (PLAN 2.1, 3); communities do not yet.
  await mainMenu(page).getByRole('link', { name: 'Społeczności' }).click();

  await expect(page).toHaveURL(/\/admin\/communities$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Nie znaleźliśmy tej strony' }),
  ).toBeVisible();
  await expect(mainMenu(page).getByRole('link', { name: 'Społeczności' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
  expect((await page.request.get('/admin/communities')).status()).toBe(404);
  await page.getByRole('link', { name: 'Wróć do pulpitu' }).click();
  await expect(page).toHaveURL(/\/admin$/);
});

test('global search sends the query to the results page', async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');

  await page.getByRole('search').getByRole('searchbox', { name: 'Szukaj' }).fill('uważność');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/admin\/search\?q=uwa%C5%BCno%C5%9B%C4%87$/);
});

test('narrow screens: the menu is a drawer that works with the keyboard', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');
  await expect(mainMenu(page)).toBeHidden();
  const open = page.getByRole('button', { name: 'Menu' });

  await open.focus();
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await expect(drawer.getByRole('navigation', { name: 'Menu główne' })).toBeVisible();
  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await drawer.getByRole('link', { name: 'Zamówienia' }).click();

  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/admin\/orders$/);
});

test('narrowest screens: no sideways scrolling, and the search moves into the drawer', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.getByRole('banner').getByRole('searchbox')).toBeHidden();
  await page.getByRole('button', { name: 'Menu' }).click();

  await expect(
    page.getByRole('dialog', { name: 'Menu' }).getByRole('searchbox', { name: 'Szukaj' }),
  ).toBeVisible();
  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
});

test('widening the window closes an open drawer and gives the page back', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAnna(page, baseURL);
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });

  await expect(page.getByRole('dialog', { name: 'Menu' })).toBeHidden();
  await mainMenu(page).getByRole('link', { name: 'Produkty' }).click();
  await expect(page).toHaveURL(/\/admin\/products$/);
});
