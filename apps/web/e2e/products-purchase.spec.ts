import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  chooseFiles,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
} from './support';

// PLAN 3 products (ADR 0032) on the demo platform: one cart for a course and a file product, paid at once through
// the Stripe stub; the file in "Twoje produkty"; a bundle that opens its course; a free product claimed with an
// emailed confirmation (double opt-in); a price changed between the cart and the payment.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const PRODUCT_URL = /\/admin\/products\/[0-9a-f-]{36}$/;
const saveButton = (page: Page) => page.getByRole('button', { name: 'Zapisz produkt' });

function pdf(name: string) {
  const body = `%PDF-1.4\n% ${name} ${run}\ntrailer << >>\n%%EOF\n`;
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(body) };
}

/** "Połącz Stripe" through the stub's onboarding, unless the demo platform is linked already. */
async function linkStripe(page: Page): Promise<void> {
  await page.goto('/admin/settings/payments');
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

/** A file product with one PDF, at a price, on sale; returns its address. */
async function fileProduct(page: Page, title: string, price: string): Promise<string> {
  const slug = `plik-${randomUUID().slice(0, 8)}`;
  await page.goto('/admin/products/new?kind=file');
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(title);
  await page.getByRole('textbox', { name: 'Adres', exact: true }).fill(slug);
  await create.click();
  await expect(page).toHaveURL(PRODUCT_URL);
  await hydrated(saveButton(page));
  await chooseFiles(
    page,
    page.getByRole('button', { name: 'wybierz z dysku' }),
    pdf(`${slug}.pdf`),
  );
  await expect(
    page
      .getByRole('list', { name: 'Pliki produktu' })
      .getByRole('link', { name: new RegExp(`^${slug}\\.pdf · `) }),
  ).toBeVisible();
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill(price);
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await saveButton(page).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  return slug;
}

/** A published course at a price; returns its id. */
async function courseForSale(
  page: Page,
  title: string,
  slug: string,
  price: string,
): Promise<string> {
  const id = await newCourse(page, title, slug, 'video');
  await publishCourse(page);
  await page.goto(`/admin/courses/${id}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill(price);
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  return id;
}

/** A buyer of their own with these items added to the cart through "Kup" links. */
async function cartWith(browser: Browser, baseURL: string | undefined, adds: string[]) {
  const buyer = await newBrowser(browser, baseURL);
  for (const add of adds) {
    await buyer.goto(`${demoStudentArea(baseURL)}/checkout?add=${add}`);
    await expect(buyer).toHaveURL(/\/checkout$/);
    await expect(buyer.getByRole('region', { name: 'Podsumowanie' })).toBeVisible();
  }
  return buyer;
}

async function payDetails(buyer: Page, email: string, name: string): Promise<void> {
  await hydrated(buyer.getByRole('button', { name: 'Dalej' }));
  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko' }).fill(name);
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await buyer.getByRole('button', { name: 'Dalej' }).click();
}

test('one cart pays a course and a file product; the file downloads from "Twoje produkty"', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  const ebook = `Ebook ${run}`;
  const ebookSlug = await fileProduct(page, ebook, '29');
  const course = `Kurs z koszyka ${run}`;
  await courseForSale(page, course, `koszyk-${run}`, '497');

  const buyer = await cartWith(browser, baseURL, [`product:${ebookSlug}`, `course:koszyk-${run}`]);
  const summary = buyer.getByRole('region', { name: 'Podsumowanie' });
  await expect(summary.getByRole('listitem')).toHaveCount(2);
  await expect(summary).toContainText(ebook);
  await expect(summary).toContainText('Produkt cyfrowy');
  await expect(summary).toContainText(/Do zapłaty\s*526,00\szł/);
  await expectAccessible(buyer, 'cart of two');
  const student = newStudent(run, 'koszyk');
  await payDetails(buyer, student.email, 'Ala Koszykowa');
  await buyer.getByRole('button', { name: /^Zapłać 526,00\szł$/ }).click();
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Dziękujemy, Ala!');
  await expect(buyer.getByText(`Produkt: ${ebook}`)).toBeVisible();
  await expect(buyer.getByText(`Kurs: ${course}`)).toBeVisible();
  // The paid cart is empty again.
  await buyer.goto(`${demoStudentArea(baseURL)}/checkout`);
  await expect(buyer.getByRole('heading', { name: 'Koszyk jest pusty' })).toBeVisible();

  // The product's email signs the buyer in; the file downloads through a short-lived link.
  const access = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${ebook}$`),
  );
  expect(access.text).toContain('Pobierz pliki');
  await buyer.goto(access.link);
  const products = buyer.getByRole('region', { name: 'Twoje produkty' });
  await expect(products).toContainText(ebook);
  // The new account has the name typed at the checkout.
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Dzień dobry, Ala');
  const downloading = buyer.waitForEvent('download');
  await products.getByRole('link', { name: `Pobierz plik ${ebookSlug}.pdf` }).click();
  expect((await downloading).suggestedFilename()).toBe(`${ebookSlug}.pdf`);
  await expectAccessible(buyer, 'student home with products');
});

test('a bundle opens its course to the buyer', async ({ page, browser, baseURL, request }) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  const course = `Kurs w pakiecie ${run}`;
  await courseForSale(page, course, `w-pakiecie-${run}`, '100');
  const ebook = `Dodatek ${run}`;
  await fileProduct(page, ebook, '10');
  const bundleSlug = `pakiet-zakup-${run}`;
  await page.goto('/admin/products/new?kind=bundle');
  const create = page.getByRole('button', { name: 'Utwórz produkt' });
  await hydrated(create);
  await page.getByRole('textbox', { name: 'Nazwa', exact: true }).fill(`Pakiet ${run}`);
  await page.getByRole('textbox', { name: 'Adres', exact: true }).fill(bundleSlug);
  await create.click();
  await expect(page).toHaveURL(PRODUCT_URL);
  await hydrated(saveButton(page));
  await page.getByRole('checkbox', { name: course, exact: true }).click();
  await page.getByRole('checkbox', { name: ebook, exact: true }).click();
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('99');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await saveButton(page).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();

  const buyer = await cartWith(browser, baseURL, [`product:${bundleSlug}`]);
  const student = newStudent(run, 'pakiet');
  await payDetails(buyer, student.email, 'Ewa Pakietowa');
  await buyer.getByRole('button', { name: /^Zapłać 99,00\szł$/ }).click();
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Dziękujemy, Ewa!');
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${course}$`),
  );
  await buyer.goto(welcome.link);
  await expect(buyer.getByRole('listitem').filter({ hasText: course })).toBeVisible();
  // The bundle's file product comes with it.
  await expect(buyer.getByRole('region', { name: 'Twoje produkty' })).toContainText(ebook);
});

test('a free product is claimed with an emailed confirmation, and a changed price shows before paying', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  const freebie = `Darmowa checklista ${run}`;
  const freeSlug = await fileProduct(page, freebie, '0');

  const visitor = await cartWith(browser, baseURL, [`product:${freeSlug}`]);
  await hydrated(visitor.getByRole('button', { name: 'Odbierz' }));
  await expect(visitor.getByRole('button', { name: 'Dalej' })).toHaveCount(0);
  await visitor.getByRole('button', { name: 'Odbierz' }).click();
  await expect(visitor.getByRole('textbox', { name: 'E-mail' })).toHaveAccessibleDescription(
    'To pole jest wymagane.',
  );
  const student = newStudent(run, 'darmowy');
  await visitor.getByRole('textbox', { name: 'E-mail' }).fill(student.email);
  await visitor.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ola Darmowa');
  // Optional and never ticked beforehand (ADR 0042); this platform set no documents, so none are accepted.
  const news = visitor.getByRole('checkbox', { name: /^Chcę dostawać e-mailem nowości i oferty/ });
  await expect(news).not.toBeChecked();
  await expect(visitor.getByRole('checkbox', { name: /^Akceptuję/ })).toHaveCount(0);
  await news.click();
  await expectAccessible(visitor, 'free claim');
  await visitor.getByRole('button', { name: 'Odbierz' }).click();
  await expect(visitor.getByRole('heading', { name: 'Sprawdź skrzynkę' })).toBeVisible();

  // The link alone confirms nothing; the button does.
  const confirm = await emailWithSubject(
    request,
    student.email,
    /^Potwierdź odbiór: Akademia Anny$/,
  );
  await visitor.goto(confirm.link);
  const confirmButton = visitor.getByRole('button', { name: 'Potwierdzam' });
  await hydrated(confirmButton);
  await expectAccessible(visitor, 'confirm a free claim');
  await confirmButton.click();
  await expect(visitor.getByRole('heading', { name: 'Gotowe!' })).toBeVisible();
  await emailWithSubject(request, student.email, new RegExp(`^Masz dostęp: ${freebie}$`));
  // The confirmed link proves the address: the typed name and the consent count from now on.
  await page.goto(`/admin/students?tab=marketing&q=${encodeURIComponent(student.email)}`);
  await page.getByRole('link', { name: 'Ola Darmowa' }).click();
  await expect(page.getByRole('region', { name: 'Dane', exact: true })).toContainText(
    /Zgoda marketingowaod \d/,
  );
  // Used once.
  await visitor.goto(confirm.link);
  await hydrated(visitor.getByRole('button', { name: 'Potwierdzam' }));
  await visitor.getByRole('button', { name: 'Potwierdzam' }).click();
  await expect(visitor.getByText('Ten link wygasł albo został już użyty.')).toBeVisible();

  // The cart keeps ids only: a price changed after adding is the server's at payment.
  const course = `Kurs droższy ${run}`;
  const courseId = await courseForSale(page, course, `drozszy-${run}`, '100');
  const buyer = await cartWith(browser, baseURL, [`course:drozszy-${run}`]);
  await expect(buyer.getByRole('region', { name: 'Podsumowanie' })).toContainText(/100,00\szł/);
  await page.goto(`/admin/courses/${courseId}/settings`);
  await hydrated(page.getByRole('button', { name: 'Zapisz zmiany' }));
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('120');
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await payDetails(buyer, newStudent(run, 'drozej').email, 'Jan Drożej');
  await expect(
    buyer.getByText(/^Cena zmieniła się od dodania do koszyka\. Do zapłaty: 120,00\szł\.$/),
  ).toBeVisible();
  await expect(buyer.getByRole('button', { name: /^Zapłać 120,00\szł$/ })).toBeVisible();
});

test('a running promo is the price at checkout, and a coupon applies to it', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  const title = `Promocja w koszyku ${run}`;
  const slug = await fileProduct(page, title, '100');
  await page.getByRole('textbox', { name: 'Cena promocyjna' }).fill('60');
  await page.getByLabel('Promocja od').fill('2020-01-01T00:00');
  await page.getByLabel('Promocja do').fill('2099-12-31T23:00');
  await saveButton(page).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();

  // 10% off for everyone: it takes 10% of the promo price.
  const code = `PROMO${run.toUpperCase()}`;
  await page.goto('/admin/coupons');
  const open = page.getByRole('button', { name: '+ Nowy kupon' }).first();
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy kupon' });
  await dialog.getByRole('textbox', { name: 'Kod' }).fill(code);
  await dialog.getByRole('radio', { name: /^Procentowy/ }).click();
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill('10');
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(dialog).toHaveCount(0);

  const buyer = await cartWith(browser, baseURL, [`product:${slug}`]);
  const summary = buyer.getByRole('region', { name: 'Podsumowanie' });
  await expect(summary).toContainText(/Do zapłaty\s*60,00\szł/);
  await hydrated(buyer.getByRole('button', { name: 'Zastosuj' }));
  await buyer.getByRole('textbox', { name: 'Kod rabatowy' }).fill(code);
  await buyer.getByRole('button', { name: 'Zastosuj' }).click();
  await expect(summary.getByText(`Kod ${code} dodany`)).toBeVisible();
  await expect(summary).toContainText(/Do zapłaty\s*54,00\szł/);
  const person = newStudent(run, 'promo');
  await payDetails(buyer, person.email, person.name);
  await expect(buyer.getByRole('button', { name: /^Zapłać 54,00\szł$/ })).toBeVisible();
});
