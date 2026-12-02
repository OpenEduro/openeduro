import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// PLAN item 1.5b: composite components in a real browser.
test.use({ locale: 'pl-PL' });

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();

test('dialog: accessible, Escape closes it and focus returns to the trigger', async ({ page }) => {
  await page.goto('/dev/ui');
  const trigger = page.getByRole('button', { name: 'Zaproś kursanta' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Zaproś kursanta' });
  await expect(dialog).toBeVisible();

  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await dialog.getByRole('link', { name: 'Podaj imię i nazwisko.' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Imię i nazwisko' })).toBeFocused();
  await page.keyboard.press('Escape');

  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('tabs, snackbar, list and full-screen editor work with the keyboard', async ({ page }) => {
  await page.goto('/dev/ui');

  await page.getByRole('tab', { name: 'Program' }).focus();
  await page.keyboard.press('ArrowRight');
  const students = page.getByRole('tab', { name: 'Kursanci' });
  await expect(students).toBeFocused();
  await page.keyboard.press('Space');
  await expect(students).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Pokaż komunikat' }).click();
  await expect(page.getByRole('status')).toContainText('Zapisano');

  await page.getByRole('button', { name: 'Następna strona' }).click();
  await expect(page.getByText('Strona 2 z 3')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Szukaj kursów' }).fill('xyz');
  await expect(page.getByText('Brak kursów pasujących do wyszukiwania')).toBeVisible();

  await page.getByRole('button', { name: 'Otwórz edytor' }).click();
  await expect(page.getByRole('heading', { name: 'Lekcja 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Zamknij edytor' }).click();
  await expect(page.getByRole('heading', { name: 'Lekcja 1' })).toBeHidden();

  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
});
