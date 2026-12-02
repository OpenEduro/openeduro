import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// PLAN item 1.5a: the UI primitives in a real browser — no axe violations in light and dark mode, keyboard use.

for (const colorScheme of ['light', 'dark'] as const) {
  test(`has no accessibility violations in ${colorScheme} mode`, async ({ browser }) => {
    const context = await browser.newContext({ colorScheme, locale: 'pl' });
    const page = await context.newPage();
    await page.goto('/dev/ui');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();

    expect(
      violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    ).toEqual([]);
    await context.close();
  });
}

test.describe('in Polish', () => {
  test.use({ locale: 'pl-PL' });

  test('works with the keyboard', async ({ page }) => {
    await page.goto('/dev/ui');

    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Zapisz' })).toBeFocused();

    const terms = page.getByRole('checkbox', { name: 'Akceptuję regulamin' });
    await terms.focus();
    await page.keyboard.press('Space');
    await expect(terms).toHaveAttribute('aria-checked', 'true');

    // Tab from the checkbox into the radio group (focus lands on the checked card), then move with the arrows.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: /Start/ })).toBeFocused();
    // Arrow keys move focus between cards; Space selects the focused card (both work in every browser).
    await page.keyboard.press('ArrowDown');
    const growth = page.getByRole('radio', { name: /Growth/ });
    await expect(growth).toBeFocused();
    await page.keyboard.press('Space');
    await expect(growth).toHaveAttribute('aria-checked', 'true');

    const bio = page.getByRole('textbox', { name: 'Opis' });
    await bio.fill('Hello');
    await expect(page.getByText('5/200')).toBeVisible();
  });
});
