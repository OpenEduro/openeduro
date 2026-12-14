import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, hydrated, newCourse, signInAsAnna } from './support';

// PLAN 3 products (D4) on the demo platform: one creator panel "Produkty" for courses and products, with the type
// tabs, search, sorting by every column, pages, "+ Nowy", the old course list's address and the sidebar (mockups
// ProductList and CourseList), and the workspace of ADR 0035: filters, saved views, the row menu, bulk status
// changes, the archive, deleting, the CSV export and the cards on phones. The e2e database is reused between runs, so every course gets this run's own title;
// the empty states of a new platform live in e2e/fresh-install. Products are created by their own editor's specs.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const mainMenu = (page: Page) => page.getByRole('navigation', { name: 'Menu główne' });
const table = (page: Page) => page.getByRole('table', { name: 'Kursy i produkty' });
const rows = (page: Page) =>
  table(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader') });
const column = (page: Page, name: string) => table(page).getByRole('columnheader', { name });

test('the sidebar has one item "Produkty" for products and courses', async ({ page }) => {
  const id = await newCourse(page, `Kurs w menu ${run}`, `kurs-w-menu-${run}`);

  // A course's screens belong to "Produkty"; "Kursy" is no longer in the menu.
  await expect(mainMenu(page).getByRole('link', { name: 'Kursy' })).toHaveCount(0);
  await expect(mainMenu(page).getByRole('link', { name: 'Produkty' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.goto(`/admin/courses/${id}/settings`);
  await expect(mainMenu(page).getByRole('link', { name: 'Produkty' })).toHaveAttribute(
    'aria-current',
    'true',
  );

  await mainMenu(page).getByRole('link', { name: 'Produkty' }).click();
  await expect(page).toHaveURL(/\/admin\/products$/);
  await expect(page).toHaveTitle('Produkty · OpenEduro');
  await expect(heading(page)).toHaveText('Produkty');
  await expect(mainMenu(page).getByRole('link', { name: 'Produkty' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('the old course list leads to the courses tab, keeping its search', async ({ page }) => {
  await page.goto('/admin/courses');
  await expect(page).toHaveURL(/\/admin\/products\?type=courses$/);
  await expect(page.getByRole('button', { name: /^Kursy \(\d+\)$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.goto(`/admin/courses?q=${encodeURIComponent(`łagodny ${run}`)}`);
  await expect(page).toHaveURL(/\/admin\/products\?type=courses&q=%C5%82agodny\+/);
  await expect(page.getByRole('searchbox', { name: 'Szukaj produktu…' })).toHaveValue(
    `łagodny ${run}`,
  );
});

test('lists a course with its type, price, sales and status, filtered by type', async ({
  page,
}) => {
  const title = `Kurs na liście ${run}`;
  const id = await newCourse(page, title, `kurs-na-liscie-${run}`);

  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole('button', { name: /^Wszystkie \(1\)$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row.getByRole('cell')).toHaveText([
    '',
    'Kurs · 0 lekcji',
    '—Bez ceny',
    '0',
    'Szkic',
    /^\d{2}\.\d{2}\.\d{4}$/,
    '',
  ]);
  await expect(row.getByRole('link', { name: title })).toHaveAttribute(
    'href',
    `/admin/courses/${id}`,
  );
  await expect(table(page).getByRole('columnheader')).toHaveText([
    '',
    'Nazwa',
    'Typ',
    'Cena',
    'Sprzedaż',
    'Status',
    'Dodano',
    'Akcje',
  ]);
  await expectAccessible(page, 'product list');

  // The courses' tab has it; the files' and the bundles' tabs do not.
  const tab = (name: RegExp) => page.getByRole('button', { name });
  await hydrated(tab(/^Kursy/));
  await tab(/^Kursy \(1\)$/).click();
  await expect(page).toHaveURL(/type=courses/);
  await expect(rows(page)).toHaveText([new RegExp(title)]);
  await tab(/^Ebooki i pliki \(0\)$/).click();
  await expect(page).toHaveURL(/type=files/);
  await expect(tab(/^Ebooki i pliki/)).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(0);
  await tab(/^Pakiety \(0\)$/).click();
  await expect(page).toHaveURL(/type=bundles/);
  await expect(rows(page)).toHaveCount(0);

  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  await rows(page).getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/courses/${id}$`));
  await expect(heading(page)).toHaveText(title);
});

test('sorts by every column, both ways, from its header', async ({ page }) => {
  await newCourse(page, `Sortowanie ${run} A`, `sortowanie-a-${run}`);
  await newCourse(page, `Sortowanie ${run} B`, `sortowanie-b-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(`sortowanie ${run}`)}`);
  const titles = [new RegExp(`Sortowanie ${run} A`), new RegExp(`Sortowanie ${run} B`)];

  // By name from A, at first.
  await expect(rows(page)).toHaveText(titles);
  await expect(column(page, 'Nazwa')).toHaveAttribute('aria-sort', 'ascending');
  const sortBy = async (name: string) => {
    const button = column(page, name).getByRole('button', { name });
    await hydrated(button);
    await button.click();
  };

  await sortBy('Nazwa');
  await expect(page).toHaveURL(/dir=desc/);
  await expect(column(page, 'Nazwa')).toHaveAttribute('aria-sort', 'descending');
  await expect(rows(page)).toHaveText([...titles].reverse());

  // The newest first, then the oldest.
  await sortBy('Dodano');
  await expect(page).toHaveURL(/sort=created&dir=desc/);
  await expect(column(page, 'Dodano')).toHaveAttribute('aria-sort', 'descending');
  await expect(column(page, 'Nazwa')).not.toHaveAttribute('aria-sort', /./);
  await expect(rows(page)).toHaveText([...titles].reverse());
  await sortBy('Dodano');
  await expect(page).toHaveURL(/sort=created(?!&dir)/);
  await expect(column(page, 'Dodano')).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows(page)).toHaveText(titles);

  for (const [name, sort, first] of [
    ['Typ', 'type', 'ascending'],
    ['Cena', 'price', 'ascending'],
    ['Sprzedaż', 'sales', 'descending'],
    ['Status', 'status', 'ascending'],
  ] as const) {
    await sortBy(name);
    await expect(page).toHaveURL(new RegExp(`sort=${sort}`));
    await expect(column(page, name)).toHaveAttribute('aria-sort', first);
    // Equal rows stay by name.
    await expect(rows(page)).toHaveText(titles);
  }
  await expectAccessible(page, 'product list sorted');
});

test('search: no results and clearing the search', async ({ page }) => {
  await newCourse(page, `Szukany kurs ${run}`, `szukany-${run}`);
  await page.goto('/admin/products?type=courses');
  const search = page.getByRole('searchbox', { name: 'Szukaj produktu…' });
  await hydrated(search);

  await search.fill(`SZUKANY KURS ${run}`);
  await expect(rows(page)).toHaveText([new RegExp(`Szukany kurs ${run}`)]);
  await expect(page.getByRole('navigation', { name: 'Paginacja' })).toContainText('1–1 z 1');

  await search.fill(`brak-${run}`);
  await expect(page).toHaveURL(new RegExp(`q=brak-${run}`));
  await expect(table(page)).toHaveCount(0);
  await expect(
    page.getByRole('main').getByText(`Brak wyników dla „brak-${run}”`).first(),
  ).toBeVisible();
  await expectAccessible(page, 'product list without results');
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\/admin\/products\?type=courses$/);
  await expect(rows(page).first()).toBeVisible();
});

test('"+ Nowy" offers a course, a file and a bundle', async ({ page }) => {
  await page.goto('/admin/products');
  const create = page.getByRole('button', { name: '+ Nowy' });
  await hydrated(create);
  await create.click();
  await expect(create).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('link', { name: 'Kurs', exact: true })).toHaveAttribute(
    'href',
    '/admin/courses/new',
  );
  await expect(page.getByRole('link', { name: 'Plik', exact: true })).toHaveAttribute(
    'href',
    '/admin/products/new?kind=file',
  );
  await expect(page.getByRole('link', { name: 'Pakiet', exact: true })).toHaveAttribute(
    'href',
    '/admin/products/new?kind=bundle',
  );
  await expectAccessible(page, 'product list with "+ Nowy" open');

  // Escape closes it and gives the focus back.
  await page.keyboard.press('Escape');
  await expect(create).toHaveAttribute('aria-expanded', 'false');
  await expect(create).toBeFocused();

  await create.click();
  await page.getByRole('link', { name: 'Kurs', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/courses\/new$/);
  await expect(heading(page)).toHaveText('Nowy kurs');
});

const rowOf = (page: Page, title: string) => rows(page).filter({ hasText: title });
const rowMenu = async (page: Page, title: string) => {
  const button = page.getByRole('button', { name: `Akcje: ${title}` });
  await hydrated(button);
  await button.click();
  return page.getByRole('menu');
};
const snackbar = (page: Page, text: string | RegExp) =>
  page.getByRole('status').filter({ hasText: text });

test('the row menu duplicates a course as a draft and opens the copy', async ({ page }) => {
  const title = `Do skopiowania ${run}`;
  await newCourse(page, title, `do-skopiowania-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  const menu = await rowMenu(page, title);
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Edytuj',
    'Podgląd',
    'Kopiuj link „Kup”',
    'Duplikuj',
    'Opublikuj',
    'Archiwizuj',
    'Usuń…',
  ]);
  await expectAccessible(page, 'product list with a row menu open');
  await menu.getByRole('menuitem', { name: 'Duplikuj' }).click();
  await expect(page).toHaveURL(/\/admin\/courses\/[0-9a-f-]{36}$/);
  await expect(heading(page)).toHaveText(`${title} (kopia)`);

  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  await expect(rows(page)).toHaveCount(2);
});

test('rows are archived in bulk, found in the archive and restored', async ({ page }) => {
  const first = `Archiwum ${run} A`;
  const second = `Archiwum ${run} B`;
  await newCourse(page, first, `archiwum-a-${run}`);
  await newCourse(page, second, `archiwum-b-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(`archiwum ${run}`)}`);
  const selectAll = page.getByRole('checkbox', { name: 'Zaznacz wszystkie na tej stronie' });
  await hydrated(selectAll);
  await selectAll.click();
  const bar = page.getByRole('region', { name: 'Akcje dla zaznaczonych' });
  await expect(bar).toContainText('Zaznaczono: 2');
  await expectAccessible(page, 'product list with rows selected');
  await bar.getByRole('button', { name: 'Archiwizuj' }).click();
  await expect(snackbar(page, 'Zmieniono 2 pozycje.')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('Nic nie pasuje do filtrów')).toHaveCount(0);

  // The archive: its own filter, with what was archived.
  await page.getByRole('checkbox', { name: 'Pokaż archiwum' }).click();
  await expect(page).toHaveURL(/archived=1/);
  await expect(rows(page)).toHaveCount(2);
  await expect(rowOf(page, first)).toContainText('Archiwum');
  await expectAccessible(page, 'product list archive');
  const menu = await rowMenu(page, first);
  await menu.getByRole('menuitem', { name: 'Przywróć z archiwum' }).click();
  await expect(snackbar(page, 'Zmieniono 1 pozycję.')).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
});

test('a course nobody bought is deleted after typing its name', async ({ page }) => {
  const title = `Do usunięcia ${run}`;
  await newCourse(page, title, `do-usuniecia-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  const menu = await rowMenu(page, title);
  await menu.getByRole('menuitem', { name: 'Usuń…' }).click();
  const dialog = page.getByRole('dialog', { name: `Usunąć „${title}”?` });
  const confirm = dialog.getByRole('button', { name: 'Usuń na zawsze' });
  await expect(confirm).toHaveAttribute('aria-disabled', 'true');
  await expectAccessible(page, 'delete dialog');
  await dialog
    .getByRole('textbox', { name: `Wpisz nazwę „${title}”, aby potwierdzić` })
    .fill(title);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, `Usunięto „${title}”.`)).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test('filters live in the address and a view saves them under a name', async ({ page }) => {
  const title = `Filtrowany ${run}`;
  await newCourse(page, title, `filtrowany-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  const status = page.getByRole('combobox', { name: 'Status' });
  await hydrated(status);
  await status.selectOption('live');
  await expect(page).toHaveURL(/status=live/);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('Nic nie pasuje do filtrów')).toHaveCount(0);
  await status.selectOption('draft');
  await page.getByRole('combobox', { name: 'Cena' }).selectOption('paid');
  await expect(page).toHaveURL(/status=draft&price=paid/);
  await page.getByRole('combobox', { name: 'Cena' }).selectOption('');
  await expect(rows(page)).toHaveCount(1);

  // "Widoki" keeps the search and the filters.
  const views = page.getByRole('button', { name: 'Widoki' });
  await views.click();
  await page.getByRole('menuitem', { name: 'Zapisz bieżący widok…' }).click();
  const save = page.getByRole('dialog', { name: 'Zapisz widok' });
  await save.getByRole('button', { name: 'Zapisz widok' }).click();
  await expect(save.getByText('Wpisz nazwę widoku.')).toBeVisible();
  await save.getByRole('textbox', { name: 'Nazwa widoku' }).fill(`Szkice ${run}`);
  await save.getByRole('button', { name: 'Zapisz widok' }).click();
  await expect(snackbar(page, `Zapisano widok „Szkice ${run}”.`)).toBeVisible();

  await page.goto('/admin/products');
  await page.getByRole('button', { name: 'Widoki' }).click();
  await page.getByRole('menuitem', { name: `Szkice ${run}` }).click();
  await expect(page).toHaveURL(/status=draft/);
  await expect(page.getByRole('searchbox', { name: 'Szukaj produktu…' })).toHaveValue(title);
  await expect(rows(page)).toHaveCount(1);

  await page.getByRole('button', { name: 'Widoki' }).click();
  await page.getByRole('menuitem', { name: 'Zarządzaj widokami…' }).click();
  const manage = page.getByRole('dialog', { name: 'Zapisane widoki' });
  await manage.getByRole('button', { name: `Usuń widok „Szkice ${run}”` }).click();
  await expect(snackbar(page, 'Usunięto widok.')).toBeVisible();
});

test('the CSV export holds the rows the filters show', async ({ page }) => {
  const title = `Eksport ${run}`;
  await newCourse(page, title, `eksport-${run}`);
  const response = await page.request.get(
    `/admin/products/csv?q=${encodeURIComponent(title)}&status=draft`,
  );
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/csv');
  const lines = (await response.text()).split('\r\n');
  expect(lines[0]).toBe('\uFEFFNazwa,Typ,Status,Cena,Waluta,Sprzedaż,W sprzedaży,Adres,Dodano');
  expect(lines[1]).toMatch(
    new RegExp(`^${title},Kurs,Szkic,,,0,nie,eksport-${run},\\d{4}-\\d{2}-\\d{2}$`),
  );
  expect(lines).toHaveLength(3);
});

test('the bulk bar exports only the selected rows', async ({ page }) => {
  const kept = `Wybór ${run} A`;
  await newCourse(page, kept, `wybor-a-${run}`);
  await newCourse(page, `Wybór ${run} B`, `wybor-b-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(`Wybór ${run}`)}`);
  const row = page.getByRole('checkbox', { name: `Zaznacz: ${kept}` });
  await hydrated(row);
  await row.click();
  const bar = page.getByRole('region', { name: 'Akcje dla zaznaczonych' });
  const href = await bar.getByRole('link', { name: 'Eksportuj zaznaczone' }).getAttribute('href');
  const lines = (await (await page.request.get(href ?? '')).text()).split('\r\n');
  expect(lines).toHaveLength(3);
  expect(lines[1]).toMatch(new RegExp(`^${kept},Kurs,`));
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('rows are cards with their menu, and the filters open in a sheet', async ({ page }) => {
    const title = `Na telefonie ${run}`;
    await newCourse(page, title, `na-telefonie-${run}`);
    await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
    await expect(table(page)).toBeHidden();
    const cards = page.getByRole('list', { name: 'Kursy i produkty' }).getByRole('listitem');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('Kurs · 0 lekcji');
    await expect(page.getByRole('button', { name: `Akcje: ${title}` })).toBeVisible();
    const filters = page.getByRole('button', { name: 'Filtry' });
    await hydrated(filters);
    await filters.click();
    const sheet = page.getByRole('dialog', { name: 'Filtry' });
    await sheet.getByRole('checkbox', { name: 'Tylko w sprzedaży teraz' }).click();
    await expect(page).toHaveURL(/sale=1/);
    await expectAccessible(page, 'product list filters on a phone');
    await sheet.getByRole('button', { name: 'Pokaż wyniki' }).click();
    await expect(page.getByRole('button', { name: 'Filtry (1)' })).toBeVisible();
  });
});
