import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { demoStudentArea, expectAccessible, hydrated, signInAsAnna } from './support';

// PLAN 4 "Theme SDK" (ADR 0040) on the demo platform: the theme chosen in the list of pages changes published pages at
// once, the panel stays as it is, and a theme's block stays on its page after the theme changes. The theme belongs to
// the whole platform, so these tests run one after another and give Default back.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL', colorScheme: 'dark' });

const run = randomUUID().slice(0, 8);
const path = `/motyw-${run}`;

async function chooseTheme(page: Page, name: string): Promise<void> {
  await page.goto('/admin/pages');
  const open = page.getByRole('button', { name: 'Motyw', exact: true });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Motyw stron' });
  await dialog.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
  await dialog.getByRole('button', { name: 'Zapisz motyw' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Zapisano motyw stron.' })).toBeVisible();
}

const look = (page: Page) =>
  page.locator('.oe-page').evaluate((element) => {
    const style = getComputedStyle(element);
    const heading = element.querySelector('h1');
    return {
      background: style.backgroundColor,
      primary: style.getPropertyValue('--primary'),
      heading: heading ? getComputedStyle(heading).fontFamily : '',
    };
  });

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test.afterAll(async ({ browser, baseURL }) => {
  const page = await browser.newPage({ ...(baseURL ? { baseURL } : {}), locale: 'pl-PL' });
  await signInAsAnna(page, baseURL);
  await chooseTheme(page, 'Default');
  await page.close();
});

test('a new theme changes a published page at once, in the brand colour, and leaves the panel alone', async ({
  page,
  baseURL,
}) => {
  await chooseTheme(page, 'Warm');
  const panel = () => page.locator('body').evaluate((body) => getComputedStyle(body).cssText);
  const panelBefore = await panel();

  await page.getByRole('button', { name: '+ Nowa strona' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(`Motyw ${run}`);
  await dialog.getByRole('textbox', { name: 'Adres' }).fill(path);
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(page).toHaveURL(/\/edit$/);

  // The builder shows the theme, and offers its block.
  const preview = page.frameLocator('#preview-frame');
  await expect(preview.locator('.oe-page')).toHaveCSS('background-color', 'rgb(255, 247, 237)');
  const item = page.locator('[data-puck-drawer-item][role="button"]', { hasText: 'Wyróżnienie' });
  await item.focus();
  await page.keyboard.press('Enter');
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tytuł' })
    .fill('Ważne');
  await expect(preview.locator('.oe-warm_Callout')).toContainText('Ważne');
  await expect(page.getByText(/^Zapisano/)).toBeVisible();
  await page.getByRole('button', { name: 'Opublikuj', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Opublikowano stronę.' })).toBeVisible();

  const address = `${demoStudentArea(baseURL)}${path}`;
  await page.goto(address);
  const warm = await look(page);
  expect(warm.background).toBe('rgb(255, 247, 237)');
  expect(warm.heading).toContain('Georgia');
  await expectAccessible(page, 'the page in Warm');

  // Not published again: only the platform's theme changes.
  await chooseTheme(page, 'Minimal');
  expect(await panel()).toBe(panelBefore);
  await page.goto(address);
  const minimal = await look(page);
  expect(minimal.background).toBe('rgb(240, 253, 250)');
  expect(minimal.heading).not.toContain('Georgia');
  // The platform's brand colour, in every theme.
  expect(minimal.primary).toBe(warm.primary);
  await expect(page.locator('.oe-warm_Callout')).toContainText('Ważne');
  await expectAccessible(page, 'the page in Minimal');
});

test('the dialog shows the current theme, is accessible, and keeps it on cancel', async ({
  page,
}) => {
  await chooseTheme(page, 'Minimal');
  const open = page.getByRole('button', { name: 'Motyw', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Motyw stron' });
  await expect(dialog.getByRole('radio', { name: /^Minimal/ })).toBeChecked();
  await expectAccessible(page, 'the theme dialog');
  await dialog.getByRole('radio', { name: /^Warm/ }).click();
  await dialog.getByRole('button', { name: 'Anuluj' }).click();
  await open.click();
  await expect(dialog.getByRole('radio', { name: /^Minimal/ })).toBeChecked();
});
