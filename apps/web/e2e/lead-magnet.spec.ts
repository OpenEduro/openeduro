import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  fileProduct,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
} from './support';

// PLAN 4, LeadMagnet (ADR 0044) on the demo platform: a builder page that gives a free product for an email. The
// creator's documents are in fresh-install/onboarding.spec.ts, because they would show in every cart of this platform.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const preview = (page: Page) => page.frameLocator('#preview-frame');

/** The scripts a page asks for, by address. */
async function scriptsOf(page: Page, address: string): Promise<string[]> {
  await page.goto(address);
  return page
    .locator('script[src]')
    .evaluateAll((all) => all.map((script) => (script as HTMLScriptElement).src));
}

test('a page gives a free product: sign-up, confirmation, consent, and closed once it has a price', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  const area = demoStudentArea(baseURL);
  await signInAsAnna(page, baseURL);
  const paid = `Płatny plik ${run}`;
  await fileProduct(page, paid, '29');
  const title = `Checklista ${run}`;
  const slug = await fileProduct(page, title, '0');
  const productUrl = page.url();

  // The template offers only what is free.
  await page.goto('/admin/pages');
  const create = page.getByRole('button', { name: '+ Nowa strona' });
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(`Zapis ${run}`);
  const item = dialog.getByRole('combobox', { name: 'Kurs lub produkt' });
  await item.selectOption({ label: paid });
  await dialog.getByRole('radio', { name: /^Zapis na darmowy materiał/ }).click();
  await expect(item).toHaveValue('');
  await expect(item.getByRole('option', { name: paid })).toHaveCount(0);
  await item.selectOption({ label: title });
  await expectAccessible(page, 'new sign-up page dialog');
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(page).toHaveURL(/\/admin\/pages\/[0-9a-f-]{36}\/edit$/);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(preview(page).getByRole('textbox', { name: 'E-mail' })).toBeVisible();

  // The creator's own button text.
  await expect(async () => {
    await preview(page)
      .locator('[data-puck-component="SignUp-main"]')
      .click({ position: { x: 4, y: 4 } });
    await expect(page.getByRole('heading', { level: 2, name: 'Formularz zapisu' })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  await page.getByRole('textbox', { name: /^Tekst przycisku/ }).fill('Wyślij mi checklistę');
  await expect(preview(page).getByRole('button', { name: 'Wyślij mi checklistę' })).toBeVisible();
  await expect(page.getByText(/^Zapisano/)).toBeVisible();
  await page.getByRole('button', { name: 'Opublikuj', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Opublikowana' })).toBeVisible();

  // The product's address leads to the page.
  const visitor = await newBrowser(browser, baseURL);
  await visitor.goto(`${area}/products/${slug}`);
  await expect(visitor).toHaveURL(`${area}/zapis-${run}`);
  const send = visitor.getByRole('button', { name: 'Wyślij mi checklistę' });
  await hydrated(send);
  await expectAccessible(visitor, 'sign-up page');

  // Errors are under their fields, and the focus stays where the visitor types.
  await send.click();
  const name = visitor.getByRole('textbox', { name: 'Imię i nazwisko' });
  const email = visitor.getByRole('textbox', { name: 'E-mail' });
  await expect(name).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(email).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(name).toBeFocused();
  await expectAccessible(visitor, 'sign-up page with errors');
  await name.pressSequentially('Ola Darmowa');
  await expect(name).toHaveValue('Ola Darmowa');
  await expect(name).toBeFocused();
  await email.fill('ola');
  await send.click();
  await expect(email).toBeFocused();
  await expect(email).not.toHaveAccessibleDescription('To pole jest wymagane.');

  // This platform set no documents, so none are accepted; the marketing consent is never ticked beforehand.
  await expect(visitor.getByRole('checkbox', { name: /^Akceptuję/ })).toHaveCount(0);
  const news = visitor.getByRole('checkbox', { name: /^Chcę dostawać e-mailem nowości i oferty/ });
  await expect(news).not.toBeChecked();
  await news.click();
  const student = newStudent(run, 'magnes');
  await email.fill(student.email);
  await send.click();
  const done = visitor.getByText('Sprawdź skrzynkę', { exact: true });
  await expect(done).toBeFocused();
  await expect(visitor.getByRole('status')).toContainText(student.email);
  await expect(send).toHaveCount(0);
  await expectAccessible(visitor, 'sign-up sent');

  const confirm = await emailWithSubject(
    request,
    student.email,
    /^Potwierdź odbiór: Akademia Anny$/,
  );
  await visitor.goto(confirm.link);
  const confirmButton = visitor.getByRole('button', { name: 'Potwierdzam' });
  await hydrated(confirmButton);
  await confirmButton.click();
  await expect(visitor.getByRole('heading', { name: 'Gotowe!' })).toBeVisible();
  await emailWithSubject(request, student.email, new RegExp(`^Masz dostęp: ${title}$`));
  await page.goto(`/admin/students?tab=marketing&q=${encodeURIComponent(student.email)}`);
  await expect(page.getByRole('link', { name: 'Ola Darmowa' })).toBeVisible();

  // Someone with the page open while the product gets a price: refused, and nothing is given.
  await visitor.goto(`${area}/zapis-${run}`);
  await hydrated(send);
  await page.goto(productUrl);
  const save = page.getByRole('button', { name: 'Zapisz produkt' });
  await hydrated(save);
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('19');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await name.fill('Jan Spóźniony');
  await email.fill(newStudent(run, 'spozniony').email);
  await send.click();
  await expect(visitor.getByRole('alert').filter({ hasText: 'Zapisy zamknięte' })).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText('Zapisy zamknięte')).toBeVisible();
  await expect(visitor.getByRole('textbox')).toHaveCount(0);
  await expectAccessible(visitor, 'sign-up closed');
});

test('only a page with the form loads its code', async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  const area = demoStudentArea(baseURL);
  await signInAsAnna(page, baseURL);
  const publish = async (name: string, template: RegExp, product?: string) => {
    await page.goto('/admin/pages');
    const create = page.getByRole('button', { name: '+ Nowa strona' });
    await hydrated(create);
    await create.click();
    const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
    await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(name);
    await dialog.getByRole('radio', { name: template }).click();
    if (product) {
      await dialog
        .getByRole('combobox', { name: 'Kurs lub produkt' })
        .selectOption({ label: product });
    }
    await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
    await page.getByRole('button', { name: 'Opublikuj', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Opublikowana' })).toBeVisible();
  };
  const title = `Szablon ${run}`;
  await fileProduct(page, title, '0');
  await publish(`Lekka ${run}`, /^O mnie/);
  await publish(`Formularz ${run}`, /^Zapis na darmowy materiał/, title);

  const visitor = await newBrowser(browser, baseURL);
  const plain = await scriptsOf(visitor, `${area}/lekka-${run}`);
  const withForm = await scriptsOf(visitor, `${area}/formularz-${run}`);
  await expect(visitor.getByRole('textbox', { name: 'E-mail' })).toBeVisible();
  const bodies = async (scripts: string[]) =>
    Promise.all(scripts.map(async (src) => (await visitor.request.get(src)).text()));
  const holdsForm = (texts: string[]) => texts.some((text) => text.includes('oe-sign-up-field'));
  expect(holdsForm(await bodies(withForm))).toBe(true);
  expect(holdsForm(await bodies(plain))).toBe(false);
});
