import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { chooseFiles, expectAccessible, hydrated, newStudent, signInAsAnna } from './support';

// ADR 0035, mockup ProductBuyers: who has a product, access granted by hand (without an email here), the access
// email sent again, access taken back, the search and the CSV export; a product with buyers cannot be deleted from
// the list, only archived. The e2e database is reused between runs, so everything gets this run's own names.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const TITLE = `Ebook z kupującymi ${run}`;
const SLUG = `ebook-kupujacy-${run}`;
let productId = '';

const snackbar = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });
const buyersList = (page: Page) => page.getByRole('list', { name: 'Kupujący' });

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('a product without buyers says so and offers to grant access', async ({ page }) => {
  await page.goto('/admin/products/new?kind=file');
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(TITLE);
  await page.getByRole('textbox', { name: 'Adres', exact: true }).fill(SLUG);
  await create.click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}$/);
  productId = page.url().split('/').at(-1) ?? '';
  await hydrated(page.getByRole('button', { name: 'Zapisz produkt' }));
  await chooseFiles(page, page.getByRole('button', { name: 'wybierz z dysku' }), {
    name: 'ebook.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n% ${run}\ntrailer << >>\n%%EOF\n`),
  });
  await expect(page.getByRole('list', { name: 'Pliki produktu' })).toContainText('ebook.pdf');

  await page.getByRole('link', { name: 'Zarządzaj kupującymi' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/products/${productId}/buyers$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Kupujący: ${TITLE}`);
  await expect(page.getByText('Nikt jeszcze nie ma tego produktu')).toBeVisible();
  await expectAccessible(page, 'ProductBuyers empty');
});

test('access granted by hand shows, is sent again, found and taken back', async ({ page }) => {
  const person = newStudent(run, 'reczny');
  await page.goto(`/admin/products/${productId}/buyers`);
  const grant = page.getByRole('button', { name: 'Przyznaj dostęp' }).first();
  await hydrated(grant);
  await grant.click();
  const dialog = page.getByRole('dialog', { name: 'Przyznaj dostęp' });
  await dialog.getByRole('button', { name: 'Przyznaj dostęp' }).click();
  await expect(dialog.getByText('Wpisz e-mail.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'E-mail' }).fill('nie-email');
  await dialog.getByRole('button', { name: 'Przyznaj dostęp' }).click();
  await expect(dialog.getByText('Wpisz poprawny adres e-mail.')).toBeVisible();
  await expectAccessible(page, 'ProductBuyers grant dialog');
  await dialog.getByRole('textbox', { name: 'E-mail' }).fill(person.email);
  await dialog.getByRole('checkbox', { name: 'Wyślij e-mail z linkiem do produktu' }).click();
  await dialog.getByRole('button', { name: 'Przyznaj dostęp' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, `Przyznano dostęp ${person.email}.`)).toBeVisible();
  const row = buyersList(page).getByRole('listitem').filter({ hasText: person.email });
  await expect(row).toContainText('Przyznany ręcznie');
  await expectAccessible(page, 'ProductBuyers');

  // Search by email, without results, and back.
  const search = page.getByRole('searchbox', { name: 'Szukaj po imieniu lub e-mailu…' });
  await search.fill(person.email.toUpperCase());
  await expect(buyersList(page).getByRole('listitem')).toHaveCount(1);
  await search.fill(`nikt-${run}`);
  await expect(page.getByText(`Nikt nie pasuje do „nikt-${run}”`)).toBeVisible();
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();

  // Sent again: a few times an hour at most.
  const actions = page.getByRole('button', { name: new RegExp(`^Akcje: `) }).first();
  await actions.click();
  await page.getByRole('menuitem', { name: 'Wyślij link ponownie' }).click();
  await expect(snackbar(page, `Wysłaliśmy link do ${person.email}.`)).toBeVisible();

  // The export holds the buyer.
  const csv = await page.request.get(`/admin/products/${productId}/buyers/csv`);
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text.split('\r\n')[0]).toBe(
    '﻿Imię i nazwisko,E-mail,Źródło,Dostęp od,Dostęp do,Kwota,Waluta',
  );
  expect(text).toContain(`${person.email},Przyznany ręcznie,`);

  // Taken back after its confirmation: the row stays, its access ended.
  await actions.click();
  await page.getByRole('menuitem', { name: 'Odbierz dostęp' }).click();
  const confirm = page.getByRole('dialog', { name: `Odebrać dostęp ${person.email}?` });
  await confirm.getByRole('button', { name: 'Odbierz dostęp' }).click();
  await expect(snackbar(page, `Odebrano dostęp ${person.email}.`)).toBeVisible();
  await expect(row).toContainText('Dostęp zakończony');
});

test('a product with buyers cannot be deleted from the list, only archived', async ({ page }) => {
  await page.goto(`/admin/products?q=${encodeURIComponent(TITLE)}`);
  const menu = page.getByRole('button', { name: `Akcje: ${TITLE}` });
  await hydrated(menu);
  await menu.click();
  await page.getByRole('menuitem', { name: 'Usuń…' }).click();
  const dialog = page.getByRole('dialog', { name: `Usunąć „${TITLE}”?` });
  await dialog
    .getByRole('textbox', { name: `Wpisz nazwę „${TITLE}”, aby potwierdzić` })
    .fill(TITLE);
  await dialog.getByRole('button', { name: 'Usuń na zawsze' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Ktoś już to kupił, dostał albo zamówił.');
  await expectAccessible(page, 'delete refused');
  await dialog.getByRole('button', { name: 'Archiwizuj' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, 'Zmieniono 1 pozycję.')).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Kursy i produkty' })
      .getByRole('row')
      .filter({ hasText: TITLE }),
  ).toHaveCount(0);
});
