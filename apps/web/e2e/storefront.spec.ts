import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  addStudent,
  courseForSale,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
  signInWithLink,
} from './support';

// ADR 0041 on the demo platform: the catalogue (mockup Storefront) and a product page into the cart, the 404 page
// (NotFound), and the student's account (StudentAccount) up to deleting it. Hidden and private items, and what is
// deleted, are covered by the modules' tests; paying an overdue installment by installments.spec.ts.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);

test('a visitor finds a course in the catalogue and puts it into the cart', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const course = { title: `Kurs z katalogu ${run}`, slug: `katalog-${run}` };
  await signInAsAnna(page, baseURL);
  await courseForSale(page, course.title, course.slug);
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);

  // Without a page of its own at the root, the platform opens with its catalogue.
  await visitor.goto(`${area}/`);
  await expect(visitor).toHaveURL(`${area}/courses`);
  await expect(visitor).toHaveTitle('Kursy i produkty · Akademia Anny');
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Kursy i produkty');
  await expect(visitor.locator('link[rel="canonical"]')).toHaveAttribute('href', `${area}/courses`);
  await expectAccessible(visitor, 'catalogue');

  await visitor.getByRole('link', { name: course.title, exact: true }).click();
  await expect(visitor).toHaveURL(`${area}/courses/${course.slug}`);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(course.title);
  await expect(visitor.getByRole('complementary', { name: 'Zakup' })).toContainText(/497,00\szł/);
  await expect(visitor.getByRole('heading', { name: 'Program' })).toBeVisible();
  await expect(visitor.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `${area}/courses/${course.slug}`,
  );
  const data = JSON.parse(
    (await visitor.locator('script[type="application/ld+json"]').textContent()) ?? '',
  ) as Record<string, unknown>;
  expect(data).toMatchObject({
    '@type': 'Course',
    name: course.title,
    offers: { price: '497.00', priceCurrency: 'PLN' },
  });
  await expectAccessible(visitor, 'product page');
  const sitemap = await (await visitor.request.get(`${area}/sitemap.xml`)).text();
  expect(sitemap).toContain(`<loc>${area}/courses/${course.slug}</loc>`);

  await visitor.goto(`${area}/checkout`);
  await expect(visitor.getByRole('link', { name: 'Zobacz kursy i produkty' })).toHaveAttribute(
    'href',
    '/courses',
  );
  await visitor.goBack();
  await visitor.getByRole('link', { name: 'Kup', exact: true }).click();
  await expect(visitor.getByText(course.title).first()).toBeVisible();
  await expect(
    visitor.getByRole('button', { name: `Usuń z koszyka: ${course.title}` }),
  ).toBeVisible();
  await expect(visitor.getByRole('contentinfo')).toContainText('Akademia Anny');
});

test('an address that leads nowhere shows the way back in the look of the platform', async ({
  browser,
  baseURL,
}) => {
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  for (const path of [
    `/courses/nie-ma-${run}`,
    `/products/nie-ma-${run}`,
    '/learn/nie-ma/tego',
    `/nie-ma-${run}`,
  ]) {
    expect((await visitor.goto(`${area}${path}`))?.status(), path).toBe(404);
    await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(
      'Nie znaleźliśmy tej strony',
    );
    await expect(visitor).toHaveTitle('Nie znaleźliśmy tej strony · Akademia Anny');
    await expect(visitor.getByRole('link', { name: 'Zobacz kursy' })).toHaveAttribute(
      'href',
      '/courses',
    );
    await expectAccessible(visitor, `404 at ${path}`);
  }
});

test('a student changes the account, downloads their data and deletes it with the emailed link', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  const course = { title: `Kurs konta ${run}`, slug: `konto-${run}` };
  const student = newStudent(run, 'konto');
  const area = demoStudentArea(baseURL);
  await signInAsAnna(page, baseURL);
  const courseId = await courseForSale(page, course.title, course.slug);
  await addStudent(page, courseId, student.email);

  const learner = await newBrowser(browser, baseURL);
  await learner.goto(`${area}/learn/login`);
  await expect(learner.getByRole('link', { name: 'Zobacz kursy' })).toHaveAttribute(
    'href',
    '/courses',
  );
  await signInWithLink(learner, request, area, student.email);
  const menu = learner.getByRole('navigation', { name: 'Menu kursanta' });
  await menu.getByRole('link', { name: 'Zakupy' }).click();
  await expect(learner).toHaveURL(`${area}/learn/purchases`);
  await expect(learner.getByText('Nie masz jeszcze zakupów')).toBeVisible();
  await expectAccessible(learner, 'empty purchases');

  await menu.getByRole('link', { name: 'Ustawienia konta' }).click();
  await expect(learner).toHaveURL(`${area}/learn/account`);
  const save = learner.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await expectAccessible(learner, 'student account');
  // A first password: no current one is asked for; errors sit under their fields.
  await expect(learner.getByLabel('Obecne hasło')).toHaveCount(0);
  await learner.getByLabel('Nowe hasło', { exact: true }).fill('Dobre haslo 42');
  await learner.getByLabel('Powtórz nowe hasło').fill('Inne haslo 42');
  await save.click();
  await expect(learner.getByLabel('Powtórz nowe hasło')).toHaveAccessibleDescription(
    'Hasła nie są takie same.',
  );
  await learner.getByLabel('Powtórz nowe hasło').fill('Dobre haslo 42');
  await learner.getByRole('textbox', { name: 'Imię i nazwisko' }).fill('Ola Kontowa');
  await save.click();
  await expect(learner.getByText('Zapisano zmiany')).toBeVisible();
  await expect(learner.getByText('Hasło ustawione. Możesz się nim logować.')).toBeVisible();
  await expect(learner.getByLabel('Obecne hasło')).toBeVisible();
  await expect(learner.getByRole('button', { name: 'Moje konto: Ola Kontowa' })).toBeVisible();

  // A link to a new address that failed never says that the address changed.
  await learner.goto(`${area}/learn/account?email=changed&error=TOKEN_EXPIRED`);
  await expect(learner.getByText(/^Ten link do zmiany adresu e-mail nie działa/)).toBeVisible();
  await expect(learner.getByText('Adres e-mail zmieniony.')).toHaveCount(0);

  const downloading = learner.waitForEvent('download');
  await learner.getByRole('link', { name: 'Pobierz dane' }).click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await downloading).createReadStream()) {
    chunks.push(chunk as Buffer);
  }
  expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toMatchObject({
    account: { name: 'Ola Kontowa', email: student.email },
    courses: [{ title: course.title }],
  });

  await learner.getByRole('button', { name: 'Usuń konto' }).click();
  const dialog = learner.getByRole('dialog', { name: 'Usunąć konto?' });
  const send = dialog.getByRole('button', { name: 'Wyślij link potwierdzający' });
  await expectAccessible(learner, 'delete account dialog');
  await dialog.getByRole('textbox').fill('USUŃ');
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(learner.getByText(`Wysłaliśmy link na ${student.email}.`)).toBeVisible();
  const email = await emailWithSubject(request, student.email, /^Potwierdź usunięcie konta$/);

  // Opening the link deletes nothing; a wrong one is refused.
  await learner.goto(`${area}/learn/account/delete?token=zly`);
  const confirm = learner.getByRole('button', { name: 'Usuń konto na zawsze' });
  await hydrated(confirm);
  await confirm.click();
  await expect(learner.getByText(/^Ten link wygasł/)).toBeVisible();
  await learner.goto(email.link);
  await hydrated(confirm);
  await expectAccessible(learner, 'confirm deleting the account');
  await confirm.click();
  await expect(learner.getByRole('heading', { level: 1 })).toHaveText('Konto usunięte');
  await learner.goto(`${area}/learn`);
  await expect(learner).toHaveURL(`${area}/learn/login`);
  await page.reload();
  await expect(page.getByText(student.email)).toHaveCount(0);
});
