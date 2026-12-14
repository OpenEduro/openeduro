import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  chooseFiles,
  expectAccessible,
  hydrated,
  newCourse,
  pngImage,
  publishCourse,
  signInAsAnna,
} from './support';

// PLAN 3 products on the demo platform: a new product (file or bundle, `?kind=` of the list's "+ Nowy") and mockup
// ProductEditor as a workspace (ADR 0035): the sections Podstawowe, Cena, Zawartość and Dostępność on one page with
// the sidebar; a file product's files sent in parts, ordered, renamed and removed; a bundle of a course and that file
// product; activation, inline errors, the free lead magnet, the promo, timed windows, the cover and the long
// description. The e2e database is reused between runs, so every product gets this run's own names and addresses.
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

const section = (page: Page, name: string) =>
  page.getByRole('region', { name: new RegExp(`^${name}`) });
const sidebar = (page: Page) =>
  page.getByRole('complementary', { name: 'Status i akcje produktu' });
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

/** Picks a file in the "Zawartość" section and waits until it is the product's. */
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
  for (const name of ['Podstawowe', 'Cena', 'Zawartość', 'Dostępność']) {
    await expect(section(page, name)).toBeVisible();
  }
  await expect(sidebar(page).getByText(`/checkout?add=product:ebook-${run}`)).toBeVisible();
  await expectAccessible(page, 'ProductEditor');

  // Activating without a price and a file is refused inline, in the sections that hold the errors.
  await sidebar(page).getByRole('combobox', { name: 'Status' }).selectOption('active');
  await saveButton(page).click();
  await expect(section(page, 'Cena')).toContainText('(1 błąd)');
  const price = page.getByRole('textbox', { name: 'Cena', exact: true });
  await expect(price).toBeFocused();
  await expect(page.getByText('Wpisz cenę, aby produkt był aktywny. 0 = bezpłatny.')).toBeVisible();
  await expectAccessible(page, 'ProductEditor with errors');

  await price.fill('49,90');
  const compareAt = page.getByRole('textbox', { name: 'Cena przekreślona' });
  await compareAt.fill('49');
  await saveButton(page).click();
  await expect(compareAt).toBeFocused();
  await expect(page.getByText('Musi być wyższa od ceny.')).toBeVisible();
  await compareAt.fill('79');
  // The preview shows what a buyer sees: the price, the struck-through price and the discount.
  await expect(section(page, 'Cena').getByText('Tak zobaczy to kupujący teraz')).toBeVisible();
  await expect(section(page, 'Cena')).toContainText('−37%');
  await saveButton(page).click();
  await expect(
    page.getByText('Aby aktywować produkt, dodaj jego plik w sekcji Zawartość.'),
  ).toBeVisible();
  await expect(sidebar(page).getByRole('combobox', { name: 'Status' })).toBeFocused();

  // Files: sent in parts, ordered with ↑ and ↓, renamed in a dialog, removed.
  await expect(page.getByText('Produkt nie ma jeszcze plików.', { exact: false })).toBeVisible();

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
  await page.getByRole('button', { name: 'Usuń plik Bonus - ćwiczenia.pdf' }).click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('ebook.pdf');

  // The sale window takes a date and a time of the platform.
  await page.getByLabel('Sprzedaż od').fill('2027-03-10T12:00');
  await page.getByLabel('Sprzedaż do').fill('2027-03-10T11:00');
  await saveButton(page).click();
  await expect(page.getByText('Koniec sprzedaży musi być po jej początku.')).toBeVisible();
  await page.getByLabel('Sprzedaż do').fill('');
  await page.getByLabel('Sprzedaż od').fill('');
  await save(page);
  await page.reload();
  await hydrated(saveButton(page));
  await expect(sidebar(page).getByRole('combobox', { name: 'Status' })).toHaveValue('active');
  // Active: no "Opublikuj" any more.
  await expect(sidebar(page).getByRole('button', { name: 'Zapisz i opublikuj' })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Cena', exact: true })).toHaveValue('49.90');
  await expect(page.getByRole('textbox', { name: 'Cena przekreślona' })).toHaveValue('79');
  await expectAccessible(page, 'ProductEditor active');

  // An active product keeps its last file.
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

  await expect(page.getByRole('group', { name: 'Kursy' })).toBeVisible();
  await page.getByRole('checkbox', { name: course, exact: true }).click();
  await saveButton(page).click();
  // The first choice of the list gets the focus (the demo platform has other courses too).
  await expect(page.locator('[role="checkbox"][aria-invalid="true"]:focus')).toHaveCount(1);
  await expect(page.getByText('Wybierz co najmniej 2 pozycje.')).toBeVisible();
  await expectAccessible(page, 'ProductEditor of a bundle with errors');
  await page.getByRole('checkbox', { name: FILE_PRODUCT, exact: true }).click();
  await expect(page.getByText('Wybierz co najmniej 2 pozycje.')).toHaveCount(0);

  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('149');
  await page.getByRole('textbox', { name: 'Raty' }).fill('3');
  await expect(section(page, 'Cena')).toContainText('albo 3 × 49,67');
  // "Zapisz i opublikuj" makes it active and saves.
  await sidebar(page).getByRole('button', { name: 'Zapisz i opublikuj' }).click();
  await expect(savedStatus(page)).toBeVisible();

  await page.reload();
  await hydrated(saveButton(page));
  await expect(page.getByRole('checkbox', { name: course, exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: FILE_PRODUCT, exact: true })).toBeChecked();
  await expectAccessible(page, 'ProductEditor of a bundle');
  await expect(sidebar(page).getByRole('combobox', { name: 'Status' })).toHaveValue('active');
});

test('a lead magnet costs 0: its price fields are locked', async ({ page }) => {
  await newProduct(page, 'file', `Darmowy poradnik ${run}`, `poradnik-${run}`);
  const price = page.getByRole('textbox', { name: 'Cena', exact: true });
  const installments = page.getByRole('textbox', { name: 'Raty' });
  const leadMagnet = page.getByRole('checkbox', {
    name: 'Dostępny za zapis na mailing (lead magnet)',
  });
  await expect(
    page.getByRole('checkbox', { name: 'Wymagaj potwierdzenia e-mailem (double opt-in)' }),
  ).toBeChecked();
  await price.fill('19');
  await installments.fill('3');
  await leadMagnet.click();
  await expect(price).toHaveValue('0');
  await expect(price).toBeDisabled();
  await expect(installments).toHaveValue('');
  await expect(installments).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Cena promocyjna' })).toBeDisabled();
  await expect(section(page, 'Cena')).toContainText('Bezpłatnie');
  await save(page);
  await expectAccessible(page, 'ProductEditor of a free product');

  await page.reload();
  await hydrated(saveButton(page));
  await expect(page.getByRole('textbox', { name: 'Cena', exact: true })).toHaveValue('0');
  await expect(leadMagnet).toBeChecked();
});

test('a promo lowers the price for a time inside the sale window', async ({ page }) => {
  await newProduct(page, 'file', `Promocja ${run}`, `promocja-${run}`);
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('100');
  const promo = page.getByRole('textbox', { name: 'Cena promocyjna' });
  await promo.fill('120');
  await saveButton(page).click();
  await expect(promo).toBeFocused();
  await expect(page.getByText('Cena promocyjna musi być niższa od ceny.')).toBeVisible();

  await promo.fill('60');
  await page.getByLabel('Promocja od').fill('2020-01-01T00:00');
  await page.getByLabel('Promocja do').fill('2099-12-31T23:00');
  // Running now: the preview shows the promo with the regular price struck through.
  const preview = section(page, 'Cena').getByRole('group', {
    name: 'Tak zobaczy to kupujący teraz',
  });
  await expect(preview).toContainText('−40%');
  await expect(preview.getByText('Promocja', { exact: true })).toBeVisible();
  await page.getByLabel('Sprzedaż do').fill('2098-01-01T00:00');
  await saveButton(page).click();
  await expect(page.getByText('Promocja musi mieścić się w oknie sprzedaży.')).toBeVisible();
  await page.getByLabel('Sprzedaż do').fill('');
  await save(page);

  await page.reload();
  await hydrated(saveButton(page));
  await expect(promo).toHaveValue('60');
  await expect(page.getByLabel('Promocja do')).toHaveValue('2099-12-31T23:00');
  await expectAccessible(page, 'ProductEditor with a promo');
});

test('the long description keeps its formatting and the cover shows in the list', async ({
  page,
}) => {
  const title = `Okładka ${run}`;
  await newProduct(page, 'file', title, `okladka-${run}`);
  const editor = page.getByRole('textbox', { name: 'Długi opis' });
  await editor.click();
  await page
    .getByRole('toolbar', { name: 'Formatowanie' })
    .getByRole('button', { name: 'Nagłówek' })
    .click();
  await page.keyboard.type('Co dostajesz');
  await page.keyboard.press('Enter');
  const bold = page.getByRole('button', { name: 'Pogrubienie' });
  await bold.click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('30 ćwiczeń');
  await save(page);

  await page.reload();
  await hydrated(saveButton(page));
  await expect(editor.getByRole('heading', { name: 'Co dostajesz' })).toBeVisible();
  await expect(editor.locator('strong')).toHaveText('30 ćwiczeń');

  // A link: Enter in its dialog applies it and saves nothing; the arrows move the caret in the address field.
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' tutaj');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Dodaj link' });
  const address = dialog.getByRole('textbox', { name: 'Adres' });
  await address.fill('example.com/kur');
  await address.press('ArrowLeft');
  await address.press('ArrowLeft');
  await address.press('ArrowLeft');
  await expect(address).toBeFocused();
  await address.press('End');
  await address.pressSequentially('sy');
  await address.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(editor.locator('a')).toHaveAttribute('href', 'https://example.com/kursy');
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toHaveCount(0);
  // "Anuluj" takes the editor back to what was saved, link and all.
  await page.getByRole('button', { name: 'Anuluj', exact: true }).click();
  await expect(editor.locator('a')).toHaveCount(0);
  await expect(editor.locator('strong')).toHaveText('30 ćwiczeń');

  // The cover saves at once and shows in the list.
  await chooseFiles(page, page.getByRole('button', { name: 'Wybierz okładkę' }), {
    name: 'okladka.png',
    mimeType: 'image/png',
    buffer: pngImage(40, 30),
  });
  await expect(page.getByRole('status').filter({ hasText: 'Dodano okładkę.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zmień okładkę' })).toBeVisible();
  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  await expect(
    page.getByRole('table', { name: 'Kursy i produkty' }).locator('img[src^="/media/"]'),
  ).toHaveCount(1);
});
