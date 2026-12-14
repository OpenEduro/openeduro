import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  chooseFiles,
  expectAccessible,
  hydrated,
  newCourse,
  publishCourse,
  signInAsAnna,
} from './support';

// PLAN 3 products on the demo platform: a new product (file or bundle, `?kind=` of the list's "+ Nowy") and mockup
// ProductEditor's tabs Podstawowe, Cena, Zawartość and Dostępność: a file product's files sent in parts, ordered,
// renamed and removed; a bundle of a course and that file product; activation, inline errors, the free lead magnet.
// The e2e database is reused between runs, so every product gets this run's own names and addresses.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const PRODUCT_URL = /\/admin\/products\/[0-9a-f-]{36}$/;
const FILE_PRODUCT = `Ebook ${run}`;

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

/** A small real PDF, made in the test. */
function pdf(name: string) {
  const body = `%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${name} ${run}\ntrailer << /Root 1 0 R >>\n%%EOF\n`;
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(body) };
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) });
const saveButton = (page: Page) => page.getByRole('button', { name: 'Zapisz produkt' });
const savedStatus = (page: Page) =>
  page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' });
const filesList = (page: Page) => page.getByRole('list', { name: 'Pliki produktu' });

/** Creates a product through the new product screen; the page ends in its editor, hydrated. */
async function newProduct(
  page: Page,
  kind: 'file' | 'bundle',
  title: string,
  slug: string,
): Promise<void> {
  await page.goto(`/admin/products/new?kind=${kind}`);
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await expect(
    page.getByRole('radio', { name: kind === 'file' ? /^Ebook \/ plik/ : /^Pakiet/ }),
  ).toBeChecked();
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'Adres', exact: true }).fill(slug);
  await create.click();
  await expect(page).toHaveURL(PRODUCT_URL);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await hydrated(saveButton(page));
}

async function save(page: Page): Promise<void> {
  await saveButton(page).click();
  await expect(savedStatus(page)).toBeVisible();
}

/** Picks a file in the "Zawartość" tab and waits until it is the product's. */
async function uploadFile(page: Page, name: string): Promise<void> {
  await chooseFiles(page, page.getByRole('button', { name: 'wybierz z dysku' }), pdf(name));
  await expect(
    filesList(page).getByRole('link', { name: new RegExp(`^${name} · `) }),
  ).toBeVisible();
}

test('the new product screen asks for a name and an address inline', async ({ page }) => {
  await page.goto('/admin/products/new?kind=file');
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await expect(page.getByRole('navigation', { name: 'Okruszki' })).toContainText('Produkty');
  await expectAccessible(page, 'NewProduct');
  await create.click();
  const name = page.getByRole('textbox', { name: 'Nazwa', exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('To pole jest wymagane.')).toHaveCount(2);
  await name.fill('Eb');
  await expect(page.getByText('Minimum 3 znaki.')).toBeVisible();
});

test('a file product gets its files, a price and goes on sale', async ({ page }) => {
  await newProduct(page, 'file', FILE_PRODUCT, `ebook-${run}`);
  await expect(page.getByRole('navigation', { name: 'Okruszki' })).toContainText(FILE_PRODUCT);
  await expect(tab(page, 'Podstawowe')).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page, 'ProductEditor · Podstawowe');

  // Activating without a price and a file is refused inline, in the tabs that hold the errors.
  await tab(page, 'Dostępność').click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await saveButton(page).click();
  await expect(tab(page, 'Cena')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'Cena')).toContainText('(1 błąd)');
  const price = page.getByRole('textbox', { name: 'Cena', exact: true });
  await expect(price).toBeFocused();
  await expect(page.getByText('Wpisz cenę, aby produkt był aktywny. 0 = bezpłatny.')).toBeVisible();
  await expectAccessible(page, 'ProductEditor · Cena with errors');

  await price.fill('49,90');
  const compareAt = page.getByRole('textbox', { name: 'Cena przekreślona' });
  await compareAt.fill('49');
  await saveButton(page).click();
  await expect(compareAt).toBeFocused();
  await expect(page.getByText('Musi być wyższa od ceny.')).toBeVisible();
  await compareAt.fill('79');
  await saveButton(page).click();
  await expect(tab(page, 'Dostępność')).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByText('Aby aktywować produkt, dodaj jego plik w zakładce Zawartość.'),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Status' })).toBeFocused();
  await expectAccessible(page, 'ProductEditor · Dostępność with errors');

  // Files: sent in parts, ordered with ↑ and ↓, renamed in a dialog, removed.
  await tab(page, 'Zawartość').click();
  await expect(page.getByText('Produkt nie ma jeszcze plików.', { exact: false })).toBeVisible();
  await expectAccessible(page, 'ProductEditor · Zawartość (empty)');
  await uploadFile(page, 'ebook.pdf');
  await uploadFile(page, 'bonus.pdf');
  const items = filesList(page).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('ebook.pdf');
  await page.getByRole('button', { name: 'Przesuń plik bonus.pdf wyżej' }).click();
  await expect(items.first()).toContainText('bonus.pdf');
  await expect(page.getByRole('button', { name: 'Przesuń plik bonus.pdf niżej' })).toBeFocused();
  await page.getByRole('button', { name: 'Zmień nazwę pliku bonus.pdf' }).click();
  const rename = page.getByRole('dialog', { name: 'Zmień nazwę pliku' });
  const fileName = rename.getByRole('textbox', { name: 'Nazwa pliku' });
  await fileName.fill(' ');
  await rename.getByRole('button', { name: 'Zapisz nazwę' }).click();
  await expect(rename.getByText('To pole jest wymagane.')).toBeVisible();
  await fileName.fill('Bonus - ćwiczenia.pdf');
  await rename.getByRole('button', { name: 'Zapisz nazwę' }).click();
  await expect(rename).toHaveCount(0);
  await expect(items.first()).toContainText('Bonus - ćwiczenia.pdf');
  await expectAccessible(page, 'ProductEditor · Zawartość');
  await page.getByRole('button', { name: 'Usuń plik Bonus - ćwiczenia.pdf' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('ebook.pdf');

  // With its file and price, the product goes on sale; a reload shows what was saved.
  await tab(page, 'Dostępność').click();
  await page.getByLabel('Sprzedaż od').fill('2027-03-10');
  await page.getByLabel('Sprzedaż do').fill('2027-03-09');
  await saveButton(page).click();
  await expect(page.getByText('Data końca musi być po dacie początku.')).toBeVisible();
  await page.getByLabel('Sprzedaż do').fill('');
  await page.getByLabel('Sprzedaż od').fill('');
  await save(page);
  await page.reload();
  await hydrated(saveButton(page));
  await tab(page, 'Dostępność').click();
  await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('active');
  await expectAccessible(page, 'ProductEditor · Dostępność');
  await tab(page, 'Cena').click();
  await expect(page.getByRole('textbox', { name: 'Cena', exact: true })).toHaveValue('49.90');
  await expect(page.getByRole('textbox', { name: 'Cena przekreślona' })).toHaveValue('79');

  // An active product keeps its last file.
  await tab(page, 'Zawartość').click();
  await page.getByRole('button', { name: 'Usuń plik ebook.pdf' }).click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'Aktywny produkt musi mieć co najmniej jeden plik.' }),
  ).toBeVisible();
  await expect(filesList(page).getByRole('listitem')).toHaveCount(1);
});

test('a bundle holds a course and a file product and goes on sale', async ({ page }) => {
  // A course, a bundle and two accessibility checks: more than 30 s on a busy machine running the whole suite.
  test.setTimeout(90_000);
  const course = `Kurs do pakietu ${run}`;
  await newCourse(page, course, `kurs-pakiet-${run}`, 'video');
  await publishCourse(page);
  const bundle = `Pakiet ${run}`;
  await newProduct(page, 'bundle', bundle, `pakiet-${run}`);

  await tab(page, 'Zawartość').click();
  await expect(page.getByRole('group', { name: 'Kursy' })).toBeVisible();
  await page.getByRole('checkbox', { name: course, exact: true }).click();
  await saveButton(page).click();
  // The first choice of the list gets the focus (the demo platform has other courses too).
  await expect(page.locator('[role="checkbox"][aria-invalid="true"]:focus')).toHaveCount(1);
  await expect(page.getByText('Wybierz co najmniej 2 pozycje.')).toBeVisible();
  await expectAccessible(page, 'ProductEditor · Zawartość of a bundle with errors');
  await page.getByRole('checkbox', { name: FILE_PRODUCT, exact: true }).click();
  await expect(page.getByText('Wybierz co najmniej 2 pozycje.')).toHaveCount(0);

  await tab(page, 'Cena').click();
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('149');
  await page.getByRole('textbox', { name: 'Raty' }).fill('3');
  await tab(page, 'Dostępność').click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await save(page);

  await page.reload();
  await hydrated(saveButton(page));
  await tab(page, 'Zawartość').click();
  await expect(page.getByRole('checkbox', { name: course, exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: FILE_PRODUCT, exact: true })).toBeChecked();
  await expectAccessible(page, 'ProductEditor · Zawartość of a bundle');
  await tab(page, 'Dostępność').click();
  await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('active');
});

test('a free product is a lead magnet only at a price of 0', async ({ page }) => {
  await newProduct(page, 'file', `Darmowy poradnik ${run}`, `poradnik-${run}`);
  await tab(page, 'Cena').click();
  const price = page.getByRole('textbox', { name: 'Cena', exact: true });
  const leadMagnet = page.getByRole('checkbox', {
    name: 'Dostępny za zapis na mailing (lead magnet)',
  });
  await expect(
    page.getByRole('checkbox', { name: 'Wymagaj potwierdzenia e-mailem (double opt-in)' }),
  ).toBeChecked();
  await price.fill('19');
  await leadMagnet.click();
  await saveButton(page).click();
  await expect(price).toBeFocused();
  await expect(page.getByText('Lead magnet musi mieć cenę 0.')).toBeVisible();

  await price.fill('0');
  await page.getByRole('textbox', { name: 'Raty' }).fill('3');
  await saveButton(page).click();
  await expect(page.getByText('Raty są możliwe tylko przy cenie wyższej niż 0.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Raty' }).fill('');
  await save(page);
  await expectAccessible(page, 'ProductEditor · Cena of a free product');

  await page.reload();
  await hydrated(saveButton(page));
  await tab(page, 'Cena').click();
  await expect(page.getByRole('textbox', { name: 'Cena', exact: true })).toHaveValue('0');
  await expect(
    page.getByRole('checkbox', { name: 'Dostępny za zapis na mailing (lead magnet)' }),
  ).toBeChecked();
});
