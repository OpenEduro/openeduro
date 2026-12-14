import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// PLAN item 1.5b: composite components in a real browser.
test.use({ locale: 'pl-PL' });

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();

test('dialog: focus starts inside, a failed save focuses the invalid field, Escape returns focus', async ({
  page,
}) => {
  await page.goto('/dev/ui');
  const trigger = page.getByRole('button', { name: 'Zaproś kursanta' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Zaproś kursanta' });
  await expect(dialog).toBeVisible();
  // Radix skips links when it picks the first element to focus.
  await expect(dialog.getByRole('textbox', { name: 'Imię i nazwisko' })).toBeFocused();

  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await dialog.getByRole('button', { name: 'Zapisz' }).click();
  // The error sits under its field; there is no summary above the form.
  await expect(dialog.getByRole('textbox', { name: 'Imię i nazwisko' })).toBeFocused();
  await expect(
    dialog.getByRole('textbox', { name: 'Imię i nazwisko' }),
  ).toHaveAccessibleDescription('Podaj imię i nazwisko.');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('tabs, snackbar and list work with the keyboard and announce changes', async ({ page }) => {
  await page.goto('/dev/ui');

  await page.getByRole('tab', { name: 'Program' }).focus();
  await page.keyboard.press('ArrowRight');
  const students = page.getByRole('tab', { name: 'Kursanci' });
  await expect(students).toBeFocused();
  await page.keyboard.press('Space');
  await expect(students).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Pokaż komunikat' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Zapisano' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Następna strona' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Strona 2 z 3' })).toHaveCount(1);
  await page.getByRole('search').getByRole('searchbox', { name: 'Szukaj kursów' }).fill('xyz');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Brak kursów pasujących do wyszukiwania' }),
  ).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Brak kursów pasujących do wyszukiwania' }),
  ).toHaveCount(1);

  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
});

test('full-screen editor is a modal dialog: Escape and X close it and focus returns', async ({
  page,
}) => {
  await page.goto('/dev/ui');
  const open = page.getByRole('button', { name: 'Otwórz edytor' });
  await open.click();
  const editor = page.getByRole('dialog', { name: 'Lekcja 1' });
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Zamknij edytor' })).toBeFocused();

  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(open).toBeFocused();
  await open.click();
  await editor.getByRole('button', { name: 'Zamknij edytor' }).click();

  await expect(editor).toBeHidden();
  await expect(open).toBeFocused();
});

test('breadcrumbs navigate with the app router, without a full page reload', async ({ page }) => {
  await page.goto('/dev/ui');
  await page.evaluate(() => {
    (window as { sameDocument?: boolean }).sameDocument = true;
  });

  await page
    .getByRole('navigation', { name: 'Okruszki' })
    .getByRole('link', { name: 'Kursy' })
    .click();

  await expect(page).toHaveURL(/\/dev\/ui\?view=courses$/);
  expect(await page.evaluate(() => (window as { sameDocument?: boolean }).sameDocument)).toBe(true);
});

test('row menu, sheet and typed confirmation work with the keyboard (ADR 0035)', async ({
  page,
}) => {
  await page.goto('/dev/ui');
  const menu = page.getByRole('button', { name: 'Akcje: kurs demo' });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Duplikuj' })).toBeFocused();
  await expect(page.getByRole('menuitem', { name: 'Archiwizuj' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(menu).toBeFocused();

  await menu.click();
  await page.getByRole('menuitem', { name: 'Usuń' }).click();
  const confirm = page.getByRole('dialog', { name: 'Usunąć kurs?' });
  const remove = confirm.getByRole('button', { name: 'Usuń' });
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  await confirm.getByRole('textbox', { name: 'Wpisz nazwę, aby potwierdzić' }).fill('nie ta');
  await expect(remove).toHaveAttribute('aria-disabled', 'true');
  expect((await axe(page)).violations.map((v) => v.id)).toEqual([]);
  await page.keyboard.press('Escape');

  const sheetButton = page.getByRole('button', { name: 'Filtry' });
  await sheetButton.click();
  const sheet = page.getByRole('dialog', { name: 'Filtry' });
  await expect(sheet).toContainText('Filtry listy w panelu bocznym.');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(sheetButton).toBeFocused();
});
