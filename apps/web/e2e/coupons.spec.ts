import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import {
  courseForSale,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
} from './support';

// PLAN 3, coupons and "Dodaj do koszyka teraz" offers (ADR 0034) on the demo platform: the creator's Coupons screen
// (mockup Coupons) and the offers of a course ("Oferty w koszyku"), then buyers at the cart (mockup Checkout) with
// codes, offers and refusals, paying on the Stripe stub (e2e/stubs/stripe.ts). The e2e database is reused between
// runs, so every course, code and buyer is this run's own. The tests share this run's courses and coupons: in order.
test.describe.configure({ mode: 'serial', timeout: 180_000 });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const RUN = run.toUpperCase();
const STRIPE = `http://localhost:${process.env.E2E_STRIPE_PORT ?? 3103}`;
const main = { title: `Kurs z kuponem ${run}`, slug: `kupon-${run}` };
const extra = { title: `Kurs w ofercie ${run}`, slug: `oferta-${run}` };
const code = {
  percent: `PROC${RUN}`,
  amount: `KWOTA${RUN}`,
  emails: `MAIL${RUN}`,
  once: `RAZ${RUN}`,
  free: `FREE${RUN}`,
  ended: `KONIEC${RUN}`,
};
const VIP = newStudent(run, 'vip');
/** The main course's id, from the first test. */
let mainId = '';

const snackbar = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const couponRow = (page: Page, text: string) =>
  page.getByRole('listitem').filter({ hasText: text });
const summary = (buyer: Page) => buyer.getByRole('region', { name: 'Podsumowanie' });

/** "Połącz Stripe" through the stub's onboarding, unless the demo platform is linked already. */
async function linkStripe(page: Page): Promise<void> {
  await page.goto('/admin/settings/payments');
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

async function openCoupons(page: Page): Promise<void> {
  await page.goto('/admin/coupons');
  await expect(page.getByRole('heading', { level: 1, name: 'Kupony' })).toBeVisible();
}

/** "+ Nowy kupon": the dialog, once it reacts to input. */
async function newCouponDialog(page: Page): Promise<Locator> {
  const open = page.getByRole('button', { name: '+ Nowy kupon' }).first();
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy kupon' });
  await expect(dialog).toBeVisible();
  return dialog;
}

interface CouponFill {
  code: string;
  kind?: 'Procentowy' | 'Kwotowy';
  value: string;
  course?: string;
  emails?: string;
  usesMax?: string;
}

async function fillCoupon(dialog: Locator, coupon: CouponFill): Promise<void> {
  await dialog.getByRole('textbox', { name: 'Kod' }).fill(coupon.code);
  if (coupon.kind) await dialog.getByRole('radio', { name: new RegExp(`^${coupon.kind}`) }).click();
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill(coupon.value);
  if (coupon.course) {
    await dialog.getByRole('combobox', { name: 'Dotyczy' }).selectOption('items');
    await dialog.getByRole('searchbox', { name: 'Szukaj kursu lub produktu…' }).fill(coupon.course);
    await dialog.getByRole('checkbox', { name: coupon.course }).click();
  }
  if (coupon.emails) {
    await dialog.getByRole('combobox', { name: 'Dla kogo' }).selectOption('emails');
    await dialog.getByRole('textbox', { name: 'Adresy e-mail' }).fill(coupon.emails);
  }
  if (coupon.usesMax) {
    await dialog.getByRole('textbox', { name: 'Limit użyć (łącznie)' }).fill(coupon.usesMax);
  }
}

async function createCoupon(page: Page, coupon: CouponFill): Promise<void> {
  const dialog = await newCouponDialog(page);
  await fillCoupon(dialog, coupon);
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(snackbar(page, `Kupon ${coupon.code} utworzony.`)).toBeVisible();
  await expect(dialog).toHaveCount(0);
}

/** A buyer of their own on the platform's address with `slug` in the cart. */
async function buyerWith(browser: Browser, baseURL: string | undefined, slug: string) {
  const buyer = await newBrowser(browser, baseURL);
  await buyer.goto(`${demoStudentArea(baseURL)}/checkout?add=course:${slug}`);
  await expect(buyer).toHaveURL(/\/checkout$/);
  await hydrated(buyer.getByRole('button', { name: 'Dalej' }));
  await hydrated(buyer.getByRole('button', { name: 'Zastosuj' }));
  return buyer;
}

async function applyCode(buyer: Page, typed: string): Promise<void> {
  await buyer.getByRole('textbox', { name: 'Kod rabatowy' }).fill(typed);
  await buyer.getByRole('button', { name: 'Zastosuj' }).click();
}

/** Applies a code the summary takes, and waits for the price with it: "Dalej" waits for the cart's new price. */
async function applied(buyer: Page, typed: string): Promise<void> {
  await applyCode(buyer, typed);
  await expect(summary(buyer).getByText(`Kod ${typed} dodany`)).toBeVisible();
}

async function fillDetails(buyer: Page, person: { email: string; name: string }): Promise<void> {
  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(person.email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko' }).fill(person.name);
  const waiver = buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ });
  if (!(await waiver.isChecked())) await waiver.click();
}

/** Pays the started order on the Stripe stub and lands on the ThankYou page; returns the checkout session. */
async function pay(buyer: Page, amount: RegExp): Promise<string> {
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  await buyer.getByRole('button', { name: amount }).click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_/);
  return new URL(buyer.url()).searchParams.get('session_id') ?? '';
}

test('the creator creates coupons in the dialog, finds them and ends one now', async ({
  page,
  baseURL,
}) => {
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  mainId = await courseForSale(page, main.title, main.slug, '497');
  await courseForSale(page, extra.title, extra.slug, '200');

  await openCoupons(page);
  await expect(page.getByText('Działają dla kursów i produktów.')).toBeVisible();
  const dialog = await newCouponDialog(page);
  // Errors stay in the dialog, each under its field; the first takes the focus.
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  const codeField = dialog.getByRole('textbox', { name: 'Kod' });
  await expect(codeField).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(codeField).toBeFocused();
  await expect(dialog.getByRole('textbox', { name: /^Wartość/ })).toHaveAccessibleDescription(
    'To pole jest wymagane.',
  );
  await codeField.fill('ab');
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill('150');
  await dialog.getByRole('combobox', { name: 'Dotyczy' }).selectOption('items');
  await dialog.getByLabel('Ważny do').fill('2020-01-01');
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(codeField).toHaveAccessibleDescription(
    'Użyj 3–20 znaków: wielkie litery, cyfry, _ i -.',
  );
  await expect(dialog.getByRole('textbox', { name: /^Wartość/ })).toHaveAccessibleDescription(
    'Rabat procentowy może wynosić najwyżej 100%.',
  );
  await expect(dialog.getByText('Wybierz co najmniej jeden kurs lub produkt.')).toBeVisible();
  await expect(dialog.getByLabel('Ważny do')).toHaveAccessibleDescription(
    'Data końca nie może być przed datą początku.',
  );
  await dialog.getByLabel('Ważny do').fill('');
  // A 100% coupon anyone may use without a limit is warned about, and still allowed.
  await dialog.getByRole('combobox', { name: 'Dotyczy' }).selectOption('all');
  await dialog.getByRole('textbox', { name: /^Wartość/ }).fill('100');
  await expect(dialog.getByRole('note')).toContainText('Rabat 100% bez limitu użyć');
  await dialog.getByRole('textbox', { name: 'Limit użyć (łącznie)' }).fill('5');
  await expect(dialog.getByRole('note')).toHaveCount(0);
  await dialog.getByRole('textbox', { name: 'Limit użyć (łącznie)' }).fill('');
  await expectAccessible(page, 'new coupon dialog');
  // Typed in small letters, the code is kept in capitals.
  await codeField.fill(code.free.toLowerCase());
  await dialog.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(snackbar(page, `Kupon ${code.free} utworzony.`)).toBeVisible();

  // A code the platform has already is refused at its field.
  const again = await newCouponDialog(page);
  await fillCoupon(again, { code: code.free, value: '10' });
  await again.getByRole('button', { name: 'Utwórz kupon' }).click();
  await expect(again.getByRole('textbox', { name: 'Kod' })).toHaveAccessibleDescription(
    'Kupon z tym kodem już istnieje.',
  );
  await again.getByRole('button', { name: 'Anuluj' }).click();

  await createCoupon(page, { code: code.percent, value: '20', course: main.title });
  await createCoupon(page, { code: code.amount, kind: 'Kwotowy', value: '50' });
  await createCoupon(page, { code: code.emails, value: '10', emails: VIP.email });
  await createCoupon(page, { code: code.once, value: '30', usesMax: '1' });
  await createCoupon(page, { code: code.ended, value: '15' });

  // Search by a part of the code: this run's coupons, with their discount, scope and uses.
  await page.getByRole('searchbox', { name: 'Szukaj po kodzie…' }).fill(RUN);
  await expect(page).toHaveURL(new RegExp(`q=${RUN}`));
  await expect(couponRow(page, code.percent)).toContainText('−20%');
  await expect(couponRow(page, code.percent)).toContainText(main.title);
  await expect(couponRow(page, code.amount)).toContainText(/−50,00\szł/);
  await expect(couponRow(page, code.emails)).toContainText('dla 1 osoby');
  await expect(couponRow(page, code.once)).toContainText('0 / 1');
  await expect(couponRow(page, code.percent)).toContainText('Aktywny');
  await expectAccessible(page, 'coupons list');

  // "Zakończ teraz", confirmed: the coupon is expired at once.
  await couponRow(page, code.ended)
    .getByRole('button', { name: `Zakończ teraz: ${code.ended}` })
    .click();
  const end = page.getByRole('dialog', { name: `Zakończyć kupon ${code.ended}?` });
  await expectAccessible(page, 'end coupon dialog');
  await end.getByRole('button', { name: 'Zakończ kupon' }).click();
  await expect(snackbar(page, `Kupon ${code.ended} zakończony.`)).toBeVisible();
  await expect(couponRow(page, code.ended)).toContainText('Wygasł');
  await page.getByRole('button', { name: 'Wygasłe' }).click();
  await expect(page).toHaveURL(/status=expired/);
  await expect(couponRow(page, code.ended)).toBeVisible();
  await expect(couponRow(page, code.percent)).toHaveCount(0);

  await page.getByRole('button', { name: 'Wszystkie' }).click();
  await page.getByRole('searchbox', { name: 'Szukaj po kodzie…' }).fill(`NIEMA${RUN}`);
  await expect(
    page.getByRole('listitem').getByText(`Brak wyników dla „NIEMA${RUN}”`),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(page).toHaveURL(/\/admin\/coupons$/);
});

test('the creator offers another course in the cart of a course', async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
  await page.goto(`/admin/courses/${mainId}/settings`);
  const offers = page.getByRole('region', { name: 'Oferty w koszyku' });
  await hydrated(offers.getByRole('button', { name: 'Zapisz oferty' }));
  await expect(offers.getByText('Brak ofert.')).toBeVisible();
  await offers.getByRole('button', { name: 'Dodaj ofertę' }).click();
  await offers.getByRole('button', { name: 'Zapisz oferty' }).click();
  const item = offers.getByRole('combobox', { name: 'Kurs lub produkt' });
  await expect(item).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(item).toBeFocused();
  await item.selectOption({ label: `${extra.title} (200,00 zł)` });
  const price = offers.getByRole('textbox', { name: 'Cena w ofercie' });
  await price.fill('250');
  await offers.getByRole('button', { name: 'Zapisz oferty' }).click();
  await expect(price).toHaveAccessibleDescription('Cena oferty musi być niższa od ceny pozycji.');
  await price.fill('99');
  await offers.getByRole('textbox', { name: 'Opis (opcjonalnie)' }).fill('Drugi kurs do pary');
  await expectAccessible(page, 'course offers');
  await offers.getByRole('button', { name: 'Zapisz oferty' }).click();
  await expect(offers.getByRole('status')).toHaveText('✓ Zapisano oferty');
  await page.reload();
  await expect(offers.getByRole('textbox', { name: 'Cena w ofercie' })).toHaveValue('99');
});

test('Phase 3 done: a buyer pays with a coupon and an offer; a whole refund takes the access and the use back', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const buyer = await buyerWith(browser, baseURL, main.slug);
  const cart = summary(buyer);
  await expect(cart).toContainText(/Do zapłaty\s*497,00\szł/);
  // The offer under the summary, priced by the server.
  const offers = buyer.getByRole('region', { name: 'Dodaj do koszyka teraz' });
  await expect(offers).toContainText('Ceny tylko w tym zamówieniu.');
  await expect(offers).toContainText(extra.title);
  await expect(offers).toContainText('Drugi kurs do pary');
  await expect(offers).toContainText(/99,00\szł/);
  await expect(offers).toContainText(/200,00\szł/);

  // A wrong code is the coupons module's refusal under the field.
  const field = buyer.getByRole('textbox', { name: 'Kod rabatowy' });
  await applyCode(buyer, 'niema-takiego');
  await expect(field).toHaveAccessibleDescription('Kod „NIEMA-TAKIEGO” nie istnieje albo wygasł.');
  await expect(field).toBeFocused();
  await applyCode(buyer, code.percent.toLowerCase());
  await expect(cart.getByText(`Kod ${code.percent} dodany`)).toBeVisible();
  // The applied code's "Usuń" keeps the focus in the field's place.
  await expect(cart.getByRole('button', { name: `Usuń kod ${code.percent}` })).toBeFocused();
  await expect(cart).toContainText(new RegExp(`Rabat ${code.percent}\\s*−99,40\\szł`));
  await expect(cart).toContainText(/Do zapłaty\s*397,60\szł/);

  // The offer joins the cart; the coupon names the main course only.
  await offers.getByRole('button', { name: `Dodaj: ${extra.title}` }).click();
  await expect(offers.getByRole('button', { name: `Dodano: ${extra.title}` })).toBeVisible();
  await expect(cart.getByRole('listitem').filter({ hasText: extra.title })).toContainText(
    'Oferta w koszyku',
  );
  await expect(cart).toContainText(/Do zapłaty\s*496,60\szł/);
  await expectAccessible(buyer, 'checkout with a coupon and an offer');

  const student = newStudent(run, 'kuponowa');
  await fillDetails(buyer, { email: student.email, name: 'Ala Kuponowa' });
  const sessionId = await pay(buyer, /^Zapłać 496,60\szł$/);
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Dziękujemy, Ala!');

  // Both courses open: the welcome email signs the buyer in.
  await emailWithSubject(request, student.email, new RegExp(`^Masz dostęp: ${extra.title}$`));
  const welcome = await emailWithSubject(
    request,
    student.email,
    new RegExp(`^Masz dostęp: ${main.title}$`),
  );
  const area = demoStudentArea(baseURL);
  await buyer.goto(welcome.link);
  await expect(buyer).toHaveURL(`${area}/learn`);
  await expect(buyer.getByRole('listitem').filter({ hasText: main.title })).toBeVisible();

  await signInAsAnna(page, baseURL);
  await page.goto(`/admin/coupons?q=${code.percent}`);
  await expect(couponRow(page, code.percent)).toContainText('1 / —');

  // A whole refund in Stripe's dashboard: the access ends and the coupon's use comes back.
  const refund = await request.post(`${STRIPE}/test/checkout/sessions/${sessionId}/refund`);
  expect(refund.ok()).toBe(true);
  await expect(async () => {
    await buyer.reload();
    await expect(buyer.getByRole('listitem').filter({ hasText: main.title })).toHaveCount(0, {
      timeout: 1_000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    await page.reload();
    await expect(couponRow(page, code.percent)).toContainText('0 / —', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
});

test('a coupon that takes the whole price skips Stripe to the ThankYou page', async ({
  browser,
  baseURL,
}) => {
  const buyer = await buyerWith(browser, baseURL, main.slug);
  await applied(buyer, code.free);
  await expect(summary(buyer)).toContainText(/Do zapłaty\s*0,00\szł/);
  await fillDetails(buyer, newStudent(run, 'darmowa'));
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_free_/);
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText(/^Dziękujemy/);
  await expect(buyer.getByRole('status').first()).toContainText('opłacone');
});

test('an unpaid order never keeps a code from its owner: the next order takes its place', async ({
  browser,
  baseURL,
}) => {
  // Someone starts an order with this person's email and the code (once per person), and does not pay.
  const person = newStudent(run, 'zablokowana');
  const stranger = await buyerWith(browser, baseURL, main.slug);
  await applied(stranger, code.amount);
  await fillDetails(stranger, person);
  await stranger.getByRole('button', { name: 'Dalej' }).click();
  await expect(stranger.getByRole('heading', { level: 2, name: 'Płatność' })).toBeFocused();

  const owner = await buyerWith(browser, baseURL, main.slug);
  await applied(owner, code.amount);
  await fillDetails(owner, person);
  await pay(owner, /^Zapłać 447,00\szł$/);
});

test('"Dalej" refuses a coupon not for this email, used by this person, or used up', async ({
  browser,
  baseURL,
}) => {
  // Only for the VIP's email: anyone else is refused at the start, at the field, with the neutral refusal that never
  // tells whether an email is on the list or used the code.
  const stranger = await buyerWith(browser, baseURL, main.slug);
  await applied(stranger, code.emails);
  await fillDetails(stranger, newStudent(run, 'obca'));
  await stranger.getByRole('button', { name: 'Dalej' }).click();
  const field = stranger.getByRole('textbox', { name: 'Kod rabatowy' });
  await expect(field).toHaveAccessibleDescription(
    'Ten kod nie może być użyty przy tym zamówieniu.',
  );
  await expect(field).toBeFocused();
  await expect(summary(stranger)).toContainText(/Do zapłaty\s*497,00\szł/);

  // Once per person: the second order of the same email is refused.
  const person = newStudent(run, 'raz');
  const first = await buyerWith(browser, baseURL, main.slug);
  await applied(first, code.amount);
  await expect(summary(first)).toContainText(/Do zapłaty\s*447,00\szł/);
  await fillDetails(first, person);
  await pay(first, /^Zapłać 447,00\szł$/);
  const second = await buyerWith(browser, baseURL, main.slug);
  await applied(second, code.amount);
  await fillDetails(second, person);
  await second.getByRole('button', { name: 'Dalej' }).click();
  await expect(second.getByRole('textbox', { name: 'Kod rabatowy' })).toHaveAccessibleDescription(
    'Ten kod nie może być użyty przy tym zamówieniu.',
  );

  // One use in all: taken by the first order, refused to the next buyer already at the summary.
  const taker = await buyerWith(browser, baseURL, main.slug);
  await applied(taker, code.once);
  await fillDetails(taker, newStudent(run, 'pierwsza'));
  await pay(taker, /^Zapłać 347,90\szł$/);
  const late = await buyerWith(browser, baseURL, main.slug);
  await applyCode(late, code.once);
  await expect(late.getByRole('textbox', { name: 'Kod rabatowy' })).toHaveAccessibleDescription(
    'Ten kod został już wykorzystany.',
  );
});
