import { expect, test, type Page } from '@playwright/test';
import {
  TOMASZ,
  clientIp,
  demoStudentArea,
  expectAccessible,
  hydrated,
  signInAsAnna,
} from './support';

// PLAN 4, mockup SettingsBrand on the demo platform. Other specs running at the same time read its name and colour, so
// nothing is saved here: saving is tested on the empty installation (fresh-install/onboarding.spec.ts) and the theme in
// page-themes.spec.ts.
test.use({ locale: 'pl-PL' });

const field = (page: Page, name: string) => page.getByRole('textbox', { name });
const saveButton = (page: Page) => page.getByRole('button', { name: 'Zapisz zmiany' });

async function openBrand(page: Page): Promise<void> {
  await page.goto('/admin/settings/brand');
  await hydrated(saveButton(page));
}

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('the screen is the first settings section, shows the address and is accessible', async ({
  page,
  baseURL,
}) => {
  await page.goto('/admin/settings/data');
  const sections = page.getByRole('navigation', { name: 'Sekcje ustawień' }).getByRole('link');
  await expect(sections.first()).toHaveText('Marka i wygląd');
  await sections.first().click();
  await expect(sections.first()).toHaveAttribute('aria-current', 'page');
  const address = demoStudentArea(baseURL);
  await expect(page.getByRole('link', { name: new URL(address).host })).toHaveAttribute(
    'href',
    address,
  );
  await expectAccessible(page, 'the brand settings');
});

test('mistakes show under their fields, the first gets the focus, and nothing is saved', async ({
  page,
}) => {
  await openBrand(page);
  const name = field(page, 'Nazwa platformy');
  const color = field(page, 'Kolor główny');
  const demo = { name: await name.inputValue(), color: await color.inputValue() };
  await name.fill('A');
  await color.fill('#FFFF00');
  await saveButton(page).click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('Minimum 2 znaki.');
  await expect(color).toHaveAttribute('aria-invalid', 'true');

  await color.fill('zielony');
  await expect(color).toHaveAccessibleDescription(/#RRGGBB/);
  // Not with #FFFF00: the preview then shows on purpose how unreadable white text is on it.
  await expectAccessible(page, 'the brand settings with errors');

  // "Anuluj" gives the saved values back.
  await page.getByRole('button', { name: 'Anuluj' }).click();
  await expect(name).toHaveValue(demo.name);
  await expect(color).toHaveValue(demo.color);
  await page.reload();
  await expect(name).toHaveValue(demo.name);
});

test('a student of the platform is not let in', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), locale: 'pl-PL' });
  const area = demoStudentArea(baseURL);
  const signIn = await page.request.post(`${area}/api/auth/sign-in/email`, {
    data: TOMASZ,
    headers: { origin: area, 'x-forwarded-for': clientIp() },
  });
  expect(signIn.status(), await signIn.text()).toBe(200);
  await page.goto(`${area}/admin/settings/brand`);
  await expect(page).not.toHaveURL(/settings\/brand/);
  await expect(page.getByRole('button', { name: 'Zapisz zmiany' })).toHaveCount(0);
  await page.close();
});
