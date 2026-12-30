import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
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

// PLAN 3 installments (ADR 0039) on the demo platform: "Raty" (mockup Subscriptions) with its tabs and search, an
// installment Stripe could not charge (the student's email with the link to pay it, the tabs "Zaległe" and
// "Zaległości"), and "Anuluj raty". Stripe is the e2e stub. The 14 days before access is suspended are covered by the
// modules' tests. The e2e database is reused between runs, so the tests search by this run's own buyer.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const PLANS = '/admin/subscriptions';
const STRIPE = `http://localhost:${process.env.E2E_STRIPE_PORT ?? 3103}`;
const course = { title: `Kurs ratalny ${run}`, slug: `ratalny-${run}` };
const buyer = newStudent(run, 'raty');

const tab = (page: Page, name: string | RegExp) =>
  page.getByRole('group', { name: 'Status rat' }).getByRole('button', { name });
const search = (page: Page) =>
  page.getByRole('searchbox', { name: 'Szukaj po kursancie, produkcie lub numerze zamówienia…' });
const plan = (page: Page) => page.getByRole('listitem').filter({ hasText: buyer.email });

async function linkStripe(page: Page): Promise<void> {
  await page.goto('/admin/settings/payments');
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

/** Buys the course in 3 installments; the checkout session. */
async function buyInInstallments(browser: Browser, baseURL: string | undefined): Promise<string> {
  const page = await newBrowser(browser, baseURL);
  await page.goto(`${demoStudentArea(baseURL)}/checkout?add=course:${course.slug}`);
  await hydrated(page.getByRole('button', { name: 'Dalej' }));
  await page.getByRole('textbox', { name: 'E-mail' }).fill(buyer.email);
  await page.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill('Iga Ratalna');
  await page.getByRole('radio', { name: /^3 raty kartą/ }).click();
  await page.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await page.getByRole('button', { name: 'Dalej' }).click();
  await page.getByRole('button', { name: /^Zapłać 165,68\szł$/ }).click();
  await expect(page).toHaveURL(/\/thank-you\?session_id=cs_/);
  await expect(page.getByRole('status').first()).toHaveText(/^Zamówienie #\d+ opłacone\./);
  const session = new URL(page.url()).searchParams.get('session_id') ?? '';
  await page.context().close();
  return session;
}

/** The list searched for this run's buyer, read again until the worker has handled what Stripe sent. */
async function expectPlan(page: Page, tabParam: string, text: string | RegExp): Promise<void> {
  await expect(async () => {
    await page.goto(`${PLANS}?tab=${tabParam}&q=${encodeURIComponent(buyer.email)}`);
    await expect(plan(page)).toContainText(text, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}

test('an unpaid installment is shown and paid through the email, then the owner cancels the plan', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(240_000);
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  await courseForSale(page, course.title, course.slug);
  await page.getByRole('textbox', { name: 'Raty' }).fill('3');
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Raty' })).toHaveValue('3');
  const session = await buyInInstallments(browser, baseURL);

  // Sprzedaż → Raty: the running plan.
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Raty', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${PLANS}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Raty');
  await expect(page.getByText(/ \/ mies\. · \d+ trwając/)).toBeVisible();
  await hydrated(search(page));
  await search(page).fill(buyer.email);
  await expect(page).toHaveURL(/q=raty-/);
  await expect(plan(page)).toHaveCount(1);
  await expect(plan(page)).toContainText('Iga Ratalna');
  await expect(plan(page)).toContainText(course.title);
  await expect(plan(page)).toContainText(/165,66\szł \/ mies\./);
  await expect(plan(page)).toContainText('1/3');
  await expect(plan(page)).toContainText('Aktywne');
  await expectAccessible(page, 'installments list');
  await tab(page, /^Zaległe/).click();
  await expect(
    page.locator('strong', { hasText: `Brak wyników dla „${buyer.email}”` }),
  ).toBeVisible();

  // Stripe cannot charge the second installment: the list, the students' tab and the student's email say so.
  const failed = await request.post(
    `${STRIPE}/test/checkout/sessions/${session}/fail-installment`,
    {
      form: { amount: '16566' },
    },
  );
  expect(failed.ok()).toBe(true);
  await expectPlan(page, 'overdue', 'Zaległa płatność');
  await page.goto(`/admin/students?tab=overdue&q=${encodeURIComponent(buyer.email)}`);
  await expect(page.getByRole('button', { name: 'Zaległości' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('listitem').filter({ hasText: buyer.email })).toHaveCount(1);
  const email = await emailWithSubject(request, buyer.email, /^Nie udało się pobrać raty/, 60_000);
  expect(email.text).toMatch(/raty 165,66\szł za zamówienie #\d+/);
  expect(email.text).toContain('Masz dostęp do ');

  // The student sees it with their purchases (ADR 0041); the account cannot be deleted meanwhile.
  const area = demoStudentArea(baseURL);
  const student = await newBrowser(browser, baseURL);
  await signInWithLink(student, request, area, buyer.email);
  await student.goto(`${area}/learn/account`);
  await expect(student.getByText(/^Masz jeszcze raty do spłacenia/)).toBeVisible();
  await expect(student.getByRole('button', { name: 'Usuń konto' })).toHaveCount(0);
  await student.getByRole('link', { name: 'Zakupy' }).first().click();
  const purchase = student.getByRole('article', { name: course.title });
  await expect(purchase).toContainText('Raty: 1 z 3');
  await expect(purchase).toContainText(/Nie udało się pobrać raty\. Opłać ją do /);
  await expectAccessible(student, 'purchases with an overdue installment');
  const pay = purchase.getByRole('button', { name: /^Zapłać ratę/ });
  await hydrated(pay);

  // Paid on the page both the student area and the email lead to: the plan runs on.
  expect(email.link).toContain(`${STRIPE}/test/invoices/`);
  await pay.click();
  await expect(student).toHaveURL(email.link);
  await student.context().close();
  await expectPlan(page, 'active', '2/3');

  // "Anuluj raty": the confirmation is required, access closes unless it is left.
  const open = page.getByRole('button', { name: 'Anuluj raty: Iga Ratalna' });
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Anulować raty?' });
  const closeAccess = dialog.getByRole('checkbox', { name: /^Odbierz dostęp/ });
  const confirm = dialog.getByRole('checkbox', { name: /^Potwierdzam anulowanie/ });
  await expect(closeAccess).toBeChecked();
  await dialog.getByRole('button', { name: 'Anuluj raty' }).click();
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveAccessibleDescription('Potwierdź anulowanie.');
  await expectAccessible(page, 'cancel installments dialog');
  await confirm.click();
  await dialog.getByRole('button', { name: 'Anuluj raty' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Raty anulowane. Kursant dostanie e-mail.')).toBeVisible();
  await expectPlan(page, 'canceled', 'Anulowane');
  await expect(page.getByRole('button', { name: /^Anuluj raty/ })).toHaveCount(0);
  const canceled = await emailWithSubject(request, buyer.email, /anulowane$/, 60_000);
  expect(canceled.text).toContain('Dostęp do materiałów z zamówienia został zamknięty.');

  // The student's page: the access ended.
  await plan(page).getByRole('link', { name: 'Iga Ratalna' }).click();
  await expect(page).toHaveURL(/\/admin\/students\/[0-9a-f-]{36}$/);
  await expect(async () => {
    await page.reload();
    await expect(
      page.getByRole('region', { name: 'Dostępy (0)' }).getByText(/zakończony \d/),
    ).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
});
