import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAccessible, signInAsAnna } from './support';

// PLAN 1.6b: the layout of "Dane do faktur" opened on its own from the dashboard's setup list (mockup Onboarding5).
// Saving the step is covered on the empty installation (e2e/fresh-install/onboarding.spec.ts); these tests only look.
test.use({ locale: 'pl-PL' });

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
  await page.goto('/admin/onboarding?step=invoice');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dane do faktur');
});

async function box(
  locator: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator.toString()} has no box`);
  return found;
}

/** The step's card: the form that holds the step's heading. */
const card = (page: Page) =>
  page.locator('form').filter({ has: page.getByRole('heading', { level: 1 }) });
const viewportWidth = (page: Page) => page.evaluate(() => document.documentElement.clientWidth);

test("the step's card uses the full width, with NIP and VAT status on one line", async ({
  page,
}) => {
  const form = await box(card(page));
  const nip = await box(page.getByRole('textbox', { name: 'NIP' }));
  const vat = await box(page.getByRole('combobox', { name: 'Status VAT' }));
  const hint = await box(page.getByText('10 cyfr, bez kresek.'));
  const screen = await viewportWidth(page);

  // Panel screens are not capped (CLAUDE.md "Full width"): only the page's padding (2rem a side) is left.
  expect(form.width).toBeGreaterThanOrEqual(screen - 64 - 2);
  expect(Math.abs(nip.y - vat.y)).toBeLessThanOrEqual(1);
  expect(hint.y).toBeGreaterThanOrEqual(nip.y + nip.height);
  for (const kind of ['Jednoosobowa działalność', 'Spółka']) {
    await expect(
      page.getByRole('radio', { name: kind }).locator('[data-radio-circle]'),
    ).toBeVisible();
  }
  await expectAccessible(page, 'invoice step layout');
});

test('on a phone the step fits the screen, with the fields one under another', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });

  const scroll = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    screen: document.documentElement.clientWidth,
  }));
  const nip = await box(page.getByRole('textbox', { name: 'NIP' }));
  const vat = await box(page.getByRole('combobox', { name: 'Status VAT' }));

  expect(scroll.content).toBeLessThanOrEqual(scroll.screen);
  expect(vat.y).toBeGreaterThan(nip.y + nip.height);
  await expect(card(page)).toBeVisible();
});
