import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  courseForSale,
  demoStudentArea,
  expectAccessible,
  hydrated,
  newBrowser,
  signInAsAnna,
} from './support';

// PLAN 4, SalesPage (ADR 0043) on the demo platform: a builder page that sells a course. The rules (one page per item,
// other platforms, hidden and private courses) are covered by the modules' tests.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const BUILDER_URL = /\/admin\/pages\/([0-9a-f-]{36})\/edit$/;
const preview = (page: Page) => page.frameLocator('#preview-frame');

async function openNewPage(page: Page) {
  await page.goto('/admin/pages');
  const create = page.getByRole('button', { name: '+ Nowa strona' });
  await hydrated(create);
  await create.click();
  return page.getByRole('dialog', { name: 'Nowa strona' });
}

async function changePrice(page: Page, courseId: string, price: string) {
  await page.goto(`/admin/courses/${courseId}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill(price);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
}

test('a page sells a course: live price, the way from the catalogue, purchase, unpublishing', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const course = { title: `Kurs ze stroną ${run}`, slug: `ze-strona-${run}` };
  const variant = { title: `Wariant ${run}`, slug: `wariant-${run}` };
  const path = `/oferta-${run}`;
  await signInAsAnna(page, baseURL);
  const courseId = await courseForSale(page, course.title, course.slug);
  await courseForSale(page, variant.title, variant.slug, '797');

  // The page starts with the course's title, program and price.
  const dialog = await openNewPage(page);
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(`Oferta ${run}`);
  const item = dialog.getByRole('combobox', { name: 'Kurs lub produkt' });
  await item.selectOption({ label: course.title });
  await expectAccessible(page, 'new sales page dialog');
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(page).toHaveURL(BUILDER_URL);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText(course.title);
  const offer = preview(page).getByRole('group', { name: course.title });
  await expect(offer).toContainText(/497,00\szł/);

  // A second offer shows another course at once.
  await expect(async () => {
    await preview(page).locator('[data-puck-component="Offer-main"]').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Cena i zakup' })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  const shown = page.getByRole('combobox', { name: 'Kurs lub produkt' });
  await shown.selectOption({ label: variant.title });
  await expect(preview(page).getByRole('group', { name: variant.title })).toContainText(
    /797,00\szł/,
  );
  await shown.selectOption({ label: 'Kurs lub produkt tej strony' });
  await expect(offer).toBeVisible();
  await expect(page.getByText(/^Zapisano/)).toBeVisible();

  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  // Not published yet: the course's address shows the course itself.
  await visitor.goto(`${area}/courses/${course.slug}`);
  await expect(visitor).toHaveURL(`${area}/courses/${course.slug}`);

  const publish = page.getByRole('button', { name: 'Opublikuj', exact: true });
  await publish.click();
  await expect(page.getByRole('button', { name: 'Opublikowana' })).toBeVisible();

  await visitor.goto(`${area}/courses`);
  await visitor.getByRole('link', { name: course.title, exact: true }).click();
  await expect(visitor).toHaveURL(`${area}${path}`);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(course.title);
  await expect(visitor.getByRole('heading', { name: 'Program', exact: true })).toBeVisible();
  await expect(visitor.getByRole('heading', { level: 3, name: /^Moduł 1/ })).toBeVisible();
  await expectAccessible(visitor, 'sales page');
  const graph = JSON.parse(
    (await visitor.locator('script[type="application/ld+json"]').textContent()) ?? '',
  ) as { '@graph': Record<string, unknown>[] };
  expect(graph['@graph']).toContainEqual(
    expect.objectContaining({
      '@type': 'Course',
      url: `${area}${path}`,
      offers: expect.objectContaining({ price: '497.00' }) as unknown,
    }),
  );
  const sitemap = await (await visitor.request.get(`${area}/sitemap.xml`)).text();
  expect(sitemap).toContain(`<loc>${area}${path}</loc>`);
  expect(sitemap).not.toContain(`/courses/${course.slug}<`);
  const redirect = await visitor.request.get(`${area}/courses/${course.slug}?utm_source=ig`, {
    maxRedirects: 0,
  });
  expect(redirect.status()).toBe(307);
  expect(redirect.headers().location).toContain(`${path}?utm_source=ig`);

  // A new price shows without publishing the page again, and the button puts the course into the cart.
  await changePrice(page, courseId, '397');
  await visitor.reload();
  const bought = visitor.getByRole('group', { name: course.title });
  await expect(bought).toContainText(/397,00\szł/);
  await bought.getByRole('link', { name: 'Kup' }).click();
  await expect(
    visitor.getByRole('button', { name: `Usuń z koszyka: ${course.title}` }),
  ).toBeVisible();

  // One page per course: the refusal is under its field.
  const second = await openNewPage(page);
  await second.getByRole('textbox', { name: 'Nazwa strony' }).fill(`Druga ${run}`);
  const taken = second.getByRole('combobox', { name: 'Kurs lub produkt' });
  await taken.selectOption({ label: course.title });
  await second.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(taken).toHaveAccessibleDescription(/ma już swoją stronę sprzedażową/);
  await expect(taken).toBeFocused();

  // The course is no longer sold: the page stays and says so.
  await changePrice(page, courseId, '');
  await expect(async () => {
    await visitor.goto(`${area}/courses/${course.slug}`);
    await expect(visitor).toHaveURL(`${area}${path}`);
    await expect(visitor.getByRole('group', { name: course.title })).toContainText(
      'Sprzedaż zamknięta',
      { timeout: 1000 },
    );
  }).toPass();
  await expect(visitor.getByRole('link', { name: 'Kup' })).toHaveCount(0);
  await expectAccessible(visitor, 'sales page with the sale closed');
  await changePrice(page, courseId, '397');

  // Unpublished: the course's address shows the course again.
  await page.goto(`/admin/pages?q=${run}`);
  await page.getByRole('link', { name: `Oferta ${run}` }).click();
  const unpublish = page.getByRole('button', { name: 'Wycofaj publikację' });
  await hydrated(unpublish);
  await unpublish.click();
  await expect(unpublish).toHaveCount(0);
  await expect(async () => {
    await visitor.goto(`${area}/courses/${course.slug}`);
    await expect(visitor).toHaveURL(`${area}/courses/${course.slug}`, { timeout: 1000 });
  }).toPass();
  await expect(visitor.getByRole('complementary', { name: 'Zakup' })).toBeVisible();
});
