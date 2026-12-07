import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible, hydrated, newCourse, signInAsAnna } from './support';

// PLAN 3 products (D4) on the demo platform: one creator panel "Produkty" for courses and products, with the type
// tabs, search, sorting by every column, pages, "+ Nowy", the old course list's address and the sidebar (mockups
// ProductList and CourseList). The e2e database is reused between runs, so every course gets this run's own title;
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
    'Kurs · 0 lekcji',
    '—Bez ceny',
    '0',
    'Szkic',
    /^\d{2}\.\d{2}\.\d{4}$/,
  ]);
  await expect(row.getByRole('link', { name: title })).toHaveAttribute(
    'href',
    `/admin/courses/${id}`,
  );
  await expect(table(page).getByRole('columnheader')).toHaveText([
    'Nazwa',
    'Typ',
    'Cena',
    'Sprzedaż',
    'Status',
    'Dodano',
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
  await expect(page.getByRole('main').getByText(title)).toHaveCount(0);
  await tab(/^Pakiety \(0\)$/).click();
  await expect(page).toHaveURL(/type=bundles/);
  await expect(page.getByRole('main').getByText(title)).toHaveCount(0);

  await page.goto(`/admin/products?q=${encodeURIComponent(title)}`);
  await rows(page).getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/courses/${id}$`));
  await expect(heading(page)).toHaveText(title);
});

test('sorts by every column, both ways, from its header', async ({ page }) => {
  await newCourse(page, `Sortowanie A ${run}`, `sortowanie-a-${run}`);
  await newCourse(page, `Sortowanie B ${run}`, `sortowanie-b-${run}`);
  await page.goto(`/admin/products?q=${encodeURIComponent(`sortowanie ${run}`)}`);
  const titles = [new RegExp(`Sortowanie A ${run}`), new RegExp(`Sortowanie B ${run}`)];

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
  await expect(page.getByRole('main').getByText(`Brak wyników dla „brak-${run}”`)).toBeVisible();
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
