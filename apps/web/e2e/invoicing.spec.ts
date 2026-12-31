import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { FAKE_CONNECTIONS } from '@openeduro/invoicing/testing';
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Locator,
  type Page,
} from '@playwright/test';
import {
  courseForSale,
  demoStudentArea,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
} from './support';

// PLAN 3 invoicing (ADR 0033) on the demo platform: the settings "Płatności i faktury" (mockup SettingsPayments) with
// the invoice data, VAT rates and the invoicing service, whose keys the service checks; then buyers at the checkout's
// "Kupuję jako" (mockup Checkout) and the documents the service issues, corrects after a refund, or fails to issue
// until "Ponów". The services are the e2e stubs (e2e/stubs/invoicing.ts, the module's fakes) and Stripe is its stub.
// The e2e database is reused between runs, so every buyer and course is this run's own and the tests find their rows
// by them. The tests share the platform's settings, so they run in order. An unregistered seller's bills and sales
// record are in e2e/fresh-install/onboarding.spec.ts: the demo platform keeps a business seller for other specs.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const SETTINGS = '/admin/settings/payments';
const FAKTUROWNIA = `http://localhost:${process.env.E2E_FAKTUROWNIA_PORT ?? 3104}`;
const INFAKT = `http://localhost:${process.env.E2E_INFAKT_PORT ?? 3105}`;
const STRIPE = `http://localhost:${process.env.E2E_STRIPE_PORT ?? 3103}`;
/** NIP with a valid check digit (and the same one with a wrong one). */
const NIP = '5260001246';
const COMPANY = `Firma Szkoleniowa ${run} Sp. z o.o.`;
const RATE = `r${run.slice(0, 5)}`;
const course = { title: `Kurs z fakturą ${run}`, slug: `faktura-${run}` };

const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

/** "Połącz Stripe" through the stub's onboarding, unless the demo platform is linked already. */
async function linkStripe(page: Page): Promise<void> {
  await page.goto(SETTINGS);
  const connect = page.getByRole('button', { name: /Połącz Stripe|weryfikację w Stripe/ });
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();
}

/** The settings page once its forms react to input. */
async function openSettings(page: Page): Promise<void> {
  await page.goto(SETTINGS);
  await hydrated(region(page, 'Dane do faktur').getByRole('button', { name: 'Zapisz zmiany' }));
}

/** A buyer of their own on the platform's address with this run's course in the cart, once "Kupuję jako" shows. */
async function checkout(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const buyer = await newBrowser(browser, baseURL);
  await buyer.goto(`${demoStudentArea(baseURL)}/checkout?add=course:${course.slug}`);
  await expect(buyer).toHaveURL(/\/checkout$/);
  await hydrated(buyer.getByRole('button', { name: 'Dalej' }));
  // The fieldset comes with the platform's answer: an invoicing service is connected.
  await expect(buyer.getByRole('radio', { name: /^Firma/ })).toBeVisible();
  return buyer;
}

async function fillBuyer(buyer: Page, person: { email: string; name: string }): Promise<void> {
  await buyer.getByRole('textbox', { name: 'E-mail' }).fill(person.email);
  await buyer.getByRole('textbox', { name: 'Imię i nazwisko', exact: true }).fill(person.name);
}

async function fillCompany(buyer: Page, name: string): Promise<void> {
  await buyer.getByRole('radio', { name: /^Firma/ }).click();
  await buyer.getByRole('textbox', { name: 'Nazwa firmy' }).fill(name);
  await buyer.getByRole('textbox', { name: 'NIP' }).fill('526-000-12-46');
  await buyer.getByRole('textbox', { name: 'Ulica i numer' }).fill('Prosta 1');
  await buyer.getByRole('textbox', { name: 'Kod pocztowy' }).fill('00-001');
  await buyer.getByRole('textbox', { name: 'Miejscowość' }).fill('Warszawa');
}

/** The waiver, "Dalej", the stub's payment: the ThankYou page's checkout session and order number. */
async function pay(buyer: Page): Promise<{ sessionId: string; order: number }> {
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await buyer.getByRole('button', { name: 'Dalej' }).click();
  await buyer.getByRole('button', { name: /^Zapłać 497,00\szł$/ }).click();
  await expect(buyer).toHaveURL(/\/thank-you\?session_id=cs_/);
  const status = buyer.getByRole('status').first();
  await expect(status).toHaveText(/^Zamówienie #\d+ opłacone\./);
  const order = Number(/#(\d+)/.exec((await status.textContent()) ?? '')?.[1]);
  const sessionId = new URL(buyer.url()).searchParams.get('session_id') ?? '';
  await buyer.context().close();
  return { sessionId, order };
}

/** The documents list's rows of a buyer, read again until `check` passes (the worker issues them in the background). */
async function expectDocuments(
  page: Page,
  email: string,
  check: (rows: Locator) => Promise<void>,
  // No fragment: going to the same address with one only scrolls, it reads nothing again.
  path = SETTINGS,
): Promise<void> {
  await expect(async () => {
    await page.goto(path);
    await check(region(page, 'Dokumenty').getByRole('row').filter({ hasText: email }));
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000, 3_000] });
}

/** What the Fakturownia stub issued for a buyer, as Fakturownia keeps it. */
async function fakturowniaDocuments(
  request: APIRequestContext,
  buyerName: string,
): Promise<Record<string, unknown>[]> {
  const issued = (await (await request.get(`${FAKTUROWNIA}/test/documents`)).json()) as Record<
    string,
    unknown
  >[];
  return issued.filter((document) => document.buyer_name === buyerName);
}

const rejectNewDocuments = (request: APIRequestContext, on: boolean) =>
  request.post(`${FAKTUROWNIA}/test/reject`, { data: { on } });

/** "Program do faktur" connected to the stub's Fakturownia account, whatever is connected now. */
async function connectFakturownia(page: Page): Promise<void> {
  await openSettings(page);
  const service = region(page, 'Program do faktur');
  const change = service.getByRole('button', { name: 'Zmień dane dostępu' });
  if ((await change.count()) > 0) await change.click();
  await service.getByRole('radio', { name: /^Fakturownia/ }).click();
  await service.getByRole('textbox', { name: 'Adres konta Fakturowni' }).fill('akademia-anny');
  await service.getByLabel('Kod autoryzacyjny API').fill(FAKE_CONNECTIONS.fakturownia.apiToken);
  await service.getByRole('button', { name: 'Połącz', exact: true }).click();
  await expect(service).toContainText('Połączono: Fakturownia');
}

test('the owner fills in the invoice data, manages VAT rates and connects an invoicing service', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await signInAsAnna(page, baseURL);
  await openSettings(page);
  await expect(page).toHaveTitle(/^Płatności i faktury/);
  await expect(
    page.getByRole('navigation', { name: 'Sekcje ustawień' }).getByRole('link', {
      name: 'Płatności i faktury',
      exact: true,
    }),
  ).toHaveAttribute('aria-current', 'page');

  // "Dane do faktur": the onboarding step's fields, with the default rate of a VAT payer.
  const data = region(page, 'Dane do faktur');
  await data.getByRole('radio', { name: 'Spółka' }).click();
  await data.getByRole('textbox', { name: 'Nazwa firmy' }).fill('Akademia Anny Sp. z o.o.');
  const nip = data.getByRole('textbox', { name: 'NIP' });
  await nip.fill('5260001247');
  await data.getByRole('combobox', { name: 'Status VAT' }).selectOption('exempt');
  await data.getByRole('textbox', { name: 'Ulica i numer' }).fill('Długa 1');
  await data.getByRole('textbox', { name: 'Kod pocztowy' }).fill('00-950');
  await data.getByRole('textbox', { name: 'Miejscowość' }).fill('Warszawa');
  const basis = data.getByRole('combobox', { name: 'Podstawa zwolnienia' });
  await basis.selectOption('');
  await data.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(nip).toHaveAccessibleDescription('Nieprawidłowy NIP (błędna cyfra kontrolna).');
  await expect(nip).toBeFocused();
  await expect(basis).toHaveAccessibleDescription('Wybierz podstawę zwolnienia.');
  await nip.fill('5213017228');
  await data.getByRole('combobox', { name: 'Status VAT' }).selectOption('active');
  await expect(basis).toHaveCount(0);
  const defaultRate = data.getByRole('combobox', { name: 'Domyślna stawka VAT' });
  await defaultRate.selectOption('23');
  await data.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(data.getByRole('status')).toHaveText('✓ Zapisano zmiany');

  // "Stawki VAT": a rate of the platform's own, checked in its dialog; the default one cannot be deleted.
  const rates = region(page, 'Stawki VAT');
  await rates.getByRole('button', { name: 'Dodaj stawkę' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nowa stawka VAT' });
  await expect(dialog).toHaveAccessibleDescription(
    'Własna stawka pojawi się na liście stawek i do wyboru jako domyślna w danych do faktur.',
  );
  const code = dialog.getByRole('textbox', { name: 'Kod stawki' });
  const percent = dialog.getByRole('textbox', { name: 'Stawka (%)' });
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(code).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(code).toBeFocused();
  await code.fill('ZW');
  await percent.fill('101');
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(code).toHaveAccessibleDescription('Stawka o tym kodzie już istnieje.');
  await expect(percent).toHaveAccessibleDescription('Największa wartość to 100.');
  await code.fill(RATE);
  await percent.fill('8,5');
  await expectAccessible(page, 'new VAT rate dialog');
  await dialog.getByRole('button', { name: 'Dodaj', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`Dodano stawkę ${RATE}.`)).toBeVisible();
  await expect(rates.getByRole('button', { name: 'Dodaj stawkę' })).toBeFocused();
  const ownRate = rates.getByRole('listitem').filter({ hasText: `kod ${RATE}` });
  await expect(ownRate).toHaveText(new RegExp(`^8,5% · kod ${RATE}`));

  await defaultRate.selectOption({ label: `8,5% · kod ${RATE}` });
  await data.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(data.getByRole('status')).toHaveText('✓ Zapisano zmiany');
  await expect(ownRate).toContainText('domyślna');
  await ownRate.getByRole('button', { name: `Usuń stawkę ${RATE}` }).click();
  const remove = page.getByRole('dialog', { name: `Usunąć stawkę ${RATE}?` });
  await remove.getByRole('button', { name: 'Usuń', exact: true }).click();
  await expect(remove.getByRole('alert')).toHaveText(
    'To domyślna stawka VAT. Wybierz inną domyślną, zanim ją usuniesz.',
  );
  await remove.getByRole('button', { name: 'Anuluj' }).click();
  // The dialog has no trigger: it gives the focus back to the rate's "Usuń".
  await expect(ownRate.getByRole('button', { name: `Usuń stawkę ${RATE}` })).toBeFocused();
  await defaultRate.selectOption('23');
  await data.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await expect(data.getByRole('status')).toHaveText('✓ Zapisano zmiany');
  await ownRate.getByRole('button', { name: `Usuń stawkę ${RATE}` }).click();
  // Opened again, it no longer shows the earlier refusal.
  await expect(remove).toHaveAccessibleName(`Usunąć stawkę ${RATE}?`);
  await expect(remove.getByRole('alert')).toHaveCount(0);
  await remove.getByRole('button', { name: 'Usuń', exact: true }).click();
  await expect(page.getByText(`Usunięto stawkę ${RATE}.`)).toBeVisible();
  await expect(ownRate).toHaveCount(0);
  await expect(rates.getByRole('button', { name: 'Dodaj stawkę' })).toBeFocused();

  // "Program do faktur": an earlier run's service is disconnected first.
  const service = region(page, 'Program do faktur');
  const disconnect = service.getByRole('button', { name: 'Odłącz' });
  if ((await disconnect.count()) > 0) {
    await disconnect.click();
    const confirm = page.getByRole('dialog', { name: /^Odłączyć program/ });
    await confirm.getByRole('button', { name: 'Odłącz' }).click();
    await expect(page.getByText('Odłączono program do faktur.')).toBeVisible();
    // The form replaces the connected service: the focus goes to the section's heading.
    await expect(
      page.getByRole('heading', { name: 'Program do faktur', exact: true }),
    ).toBeFocused();
  }
  await expect(service).toContainText('OpenEduro nie łączy się z KSeF.');
  // Until a service is connected, the dashboard's setup list asks for one.
  await page.goto('/admin');
  await expect(page.getByRole('link', { name: /Podłącz program do faktur/ })).toHaveAttribute(
    'href',
    '/admin/settings/payments#invoicing-service',
  );
  await openSettings(page);

  const connect = service.getByRole('button', { name: 'Połącz', exact: true });
  await connect.click();
  await expect(service.getByRole('alert')).toHaveCount(0);
  await expect(service.getByText('Wybierz program do faktur.')).toBeVisible();
  // The group's error is read with the radio that takes the focus.
  const fakturownia = service.getByRole('radio', { name: /^Fakturownia/ });
  await expect(fakturownia).toBeFocused();
  await expect(fakturownia).toHaveAccessibleDescription('Wybierz program do faktur.');
  await expect(service.getByRole('radiogroup', { name: 'Program' })).toHaveAttribute(
    'aria-required',
    'true',
  );
  await expectAccessible(page, 'invoicing service without a service chosen');
  await fakturownia.click();
  const prefix = service.getByRole('textbox', { name: 'Adres konta Fakturowni' });
  const token = service.getByLabel('Kod autoryzacyjny API');
  await connect.click();
  await expect(prefix).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(prefix).toBeFocused();
  // Wrong keys: the service refuses them, and the form says so.
  await prefix.fill('https://akademia-anny.fakturownia.pl');
  await token.fill('zly-token-12345');
  await connect.click();
  await expect(service.getByRole('alert')).toHaveText(
    'Serwis nie przyjął tych danych dostępowych. Sprawdź je i spróbuj ponownie.',
  );
  await expect(token).toHaveAttribute('autocomplete', 'new-password');
  // Another service, then back: the key typed for the first one is not kept.
  await service.getByRole('radio', { name: /^inFakt/ }).click();
  await fakturownia.click();
  await expect(token).toHaveValue('');
  await expect(prefix).toHaveValue('https://akademia-anny.fakturownia.pl');

  // inFakt and wFirma connect against their stubs too.
  await service.getByRole('radio', { name: /^inFakt/ }).click();
  await service.getByLabel('Klucz API').fill(FAKE_CONNECTIONS.infakt.apiKey);
  await expect(
    service.getByRole('checkbox', { name: 'Środowisko testowe (sandbox)' }),
  ).not.toBeChecked();
  await connect.click();
  await expect(service).toContainText('Połączono: inFakt');
  // Connected: the focus goes to "Zmień dane dostępu", where the form's button was.
  await expect(service.getByRole('button', { name: 'Zmień dane dostępu' })).toBeFocused();
  await service.getByRole('button', { name: 'Zmień dane dostępu' }).click();
  await service.getByRole('radio', { name: /^wFirma/ }).click();
  await service.getByRole('textbox', { name: 'ID firmy' }).fill(FAKE_CONNECTIONS.wfirma.companyId);
  await service.getByLabel('Access key').fill(FAKE_CONNECTIONS.wfirma.accessKey);
  await service.getByLabel('Secret key').fill(FAKE_CONNECTIONS.wfirma.secretKey);
  await service.getByLabel('App key').fill(FAKE_CONNECTIONS.wfirma.appKey);
  await connect.click();
  await expect(service).toContainText('Połączono: wFirma');
  await expect(service).toContainText(`Konto: ${FAKE_CONNECTIONS.wfirma.companyId}`);

  // Fakturownia with its right keys; the saved keys are never shown, and empty fields keep them.
  await service.getByRole('button', { name: 'Zmień dane dostępu' }).click();
  await service.getByRole('radio', { name: /^Fakturownia/ }).click();
  await prefix.fill('akademia-anny');
  await token.fill(FAKE_CONNECTIONS.fakturownia.apiToken);
  await connect.click();
  await expect(service).toContainText('Połączono: Fakturownia');
  await expect(service).toContainText('Konto: akademia-anny');
  await expect(page.getByText('Połączono z programem Fakturownia.')).toBeVisible();
  await service.getByRole('button', { name: 'Zmień dane dostępu' }).click();
  await expect(token).toHaveValue('');
  await expect(token).toHaveAccessibleDescription(
    'Klucz jest zapisany — zostaw puste, aby go nie zmieniać.',
  );
  await connect.click();
  await expect(service).toContainText('Połączono: Fakturownia');
  await expectAccessible(page, 'payment and invoice settings');

  await page.goto('/admin');
  await expect(page.getByRole('link', { name: /Podłącz program do faktur/ })).toHaveCount(0);
});

test('a company buys a course: the invoice is issued and e-mailed, a partial refund is corrected, and a person without "Chcę fakturę" gets none', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(240_000);
  await signInAsAnna(page, baseURL);
  await linkStripe(page);
  await courseForSale(page, course.title, course.slug);

  // A person who wants no invoice: nothing is issued for them.
  const person = newStudent(run, 'bez-faktury');
  const personBuyer = await checkout(browser, baseURL);
  await fillBuyer(personBuyer, { email: person.email, name: 'Ola Bezfaktury' });
  await expect(personBuyer.getByRole('radio', { name: /^Osoba prywatna/ })).toBeChecked();
  await expect(personBuyer.getByRole('checkbox', { name: 'Chcę fakturę' })).not.toBeChecked();
  await expect(personBuyer.getByText('Ceny zawierają VAT 23%.')).toBeVisible();
  await expect(personBuyer.getByText('Fakturę wyślemy e-mailem.')).toHaveCount(0);
  const personOrder = await pay(personBuyer);

  // A company: the NIP's check digit is checked before anything is sent.
  const buyer = newStudent(run, 'firma');
  const companyBuyer = await checkout(browser, baseURL);
  await fillBuyer(companyBuyer, { email: buyer.email, name: 'Marta Firmowa' });
  // A person's invoice starts from the buyer's name; a company never takes that name as its own.
  await companyBuyer.getByRole('checkbox', { name: 'Chcę fakturę' }).click();
  await expect(
    companyBuyer.getByRole('textbox', { name: 'Imię i nazwisko na fakturze' }),
  ).toHaveValue('Marta Firmowa');
  await companyBuyer.getByRole('radio', { name: /^Firma/ }).click();
  await expect(companyBuyer.getByRole('textbox', { name: 'Nazwa firmy' })).toHaveValue('');
  await companyBuyer.getByRole('textbox', { name: 'Nazwa firmy' }).fill(COMPANY);
  const nip = companyBuyer.getByRole('textbox', { name: 'NIP' });
  // A NIP may be typed with its PL prefix or dashes.
  await expect(nip).toHaveAttribute('inputmode', 'text');
  await nip.fill('5260001247');
  await companyBuyer.getByRole('button', { name: 'Dalej' }).click();
  await expect(nip).toHaveAccessibleDescription('Nieprawidłowy NIP (błędna cyfra kontrolna).');
  await expect(nip).toBeFocused();
  await expect(
    companyBuyer.getByRole('textbox', { name: 'Ulica i numer' }),
  ).toHaveAccessibleDescription('To pole jest wymagane.');
  await nip.fill('52600012');
  await expect(nip).toHaveAccessibleDescription('NIP to 10 cyfr, bez kresek i spacji.');
  await fillCompany(companyBuyer, COMPANY);
  await expect(nip).toHaveAccessibleDescription('10 cyfr, bez kresek.');
  await expect(
    companyBuyer.getByText('Ceny zawierają VAT 23%. Fakturę wyślemy e-mailem.'),
  ).toBeVisible();
  await expectAccessible(companyBuyer, 'checkout with billing data');
  const companyOrder = await pay(companyBuyer);

  // The service issues the invoice with the stub's number and e-mails it.
  let number = '';
  await expect(async () => {
    const [invoice] = await fakturowniaDocuments(request, COMPANY);
    expect(invoice).toMatchObject({ buyer_tax_no: NIP, positions: [{ tax: '23' }] });
    number = String(invoice?.number);
  }).toPass({ timeout: 90_000 });
  await expectDocuments(page, buyer.email, async (rows) => {
    const invoice = rows.filter({ hasText: 'Faktura' });
    await expect(invoice).toContainText(`#${companyOrder.order}`, { timeout: 1_000 });
    await expect(invoice).toContainText(number, { timeout: 1_000 });
    await expect(invoice).toContainText(/497,00\szł/, { timeout: 1_000 });
    await expect(invoice).toContainText('Wystawiona', { timeout: 1_000 });
    await expect(invoice).toContainText('E-mail: Wysłany do kupującego', { timeout: 1_000 });
  });
  const invoiceRow = region(page, 'Dokumenty')
    .getByRole('row')
    .filter({ hasText: buyer.email })
    .filter({ hasText: 'Faktura' });
  await expect(
    invoiceRow.getByRole('link', {
      name: `Otwórz Faktura ${number} w programie do faktur (nowa karta)`,
    }),
  ).toHaveAttribute('href', new RegExp(`^${FAKTUROWNIA}/invoice/`));
  // Nothing was issued for the person who wanted no invoice, though the order is paid.
  await expect(
    region(page, 'Dokumenty').getByRole('row').filter({ hasText: person.email }),
  ).toHaveCount(0);

  // 100 zł refunded in Stripe's dashboard: a correction by that amount follows.
  const refund = await request.post(
    `${STRIPE}/test/checkout/sessions/${companyOrder.sessionId}/refund`,
    {
      form: { amount: '10000' },
    },
  );
  expect(refund.ok()).toBe(true);
  await expectDocuments(page, buyer.email, async (rows) => {
    const correction = rows.filter({ hasText: 'Korekta' });
    await expect(correction).toContainText(/100,00\szł/, { timeout: 1_000 });
    await expect(correction).toContainText('Wystawiona', { timeout: 1_000 });
  });
  await expectAccessible(page, 'documents list');

  // The invoice's order opens its page (PLAN 3 orders, ADR 0037): both documents, and the refund made in Stripe.
  await invoiceRow.getByRole('link', { name: `#${companyOrder.order}`, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    `Zamówienie #${companyOrder.order}`,
  );
  const orderDocuments = region(page, 'Dokumenty').getByRole('table');
  await expect(orderDocuments.getByRole('row').filter({ hasText: 'Faktura' })).toHaveCount(1);
  await expect(orderDocuments.getByRole('row').filter({ hasText: 'Korekta' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Pobierz fakturę' })).toHaveAttribute(
    'href',
    new RegExp(`^${FAKTUROWNIA}/invoice/`),
  );
  await expect(region(page, 'Historia').getByRole('listitem')).toContainText([
    /zwrot 100,00\szł w panelu Stripe/,
  ]);
  await page.goto(SETTINGS);

  // The CSV of this month's paid orders, with the company's data and its documents' numbers.
  const exportForm = region(page, 'Eksport CSV');
  await hydrated(exportForm.getByRole('button', { name: 'Pobierz CSV' }));
  const downloading = page.waitForEvent('download');
  await exportForm.getByRole('button', { name: 'Pobierz CSV' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^paid-orders-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const csv = await readFile((await download.path()) ?? '', 'utf8');
  expect(csv.split('\r\n')[0]).toContain('"Numer zamówienia","Data zapłaty","Kupujący"');
  const companyLine = csv.split('\r\n').find((line) => line.startsWith(`"${companyOrder.order}",`));
  expect(companyLine).toContain(`"${COMPANY}","${NIP}","Prosta 1, 00-001 Warszawa"`);
  expect(companyLine).toContain(`"497.00","100.00","PLN"`);
  expect(companyLine).toContain(number);
  const personLine = csv.split('\r\n').find((line) => line.startsWith(`"${personOrder.order}",`));
  expect(personLine).toContain(`"${person.email}","person","","",""`);
  await expect(exportForm.getByRole('status')).toHaveText('Pobieranie rozpoczęte.');

  // The route's refusals show in place, the page stays (answers stubbed: a real period over 10 000 orders is not
  // made here, and only owners and admins reach the page).
  const csvRoute = /\/admin\/settings\/payments\/paid-orders\?/;
  await page.route(csvRoute, (route) => route.fulfill({ status: 403 }));
  await exportForm.getByRole('button', { name: 'Pobierz CSV' }).click();
  await expect(exportForm.getByRole('alert')).toHaveText(
    'Pliki CSV pobierają tylko właściciel i administratorzy platformy.',
  );
  await page.unroute(csvRoute);
  await page.route(csvRoute, (route) =>
    route.fulfill({ status: 422, json: { error: 'too-many-orders', max: 10_000 } }),
  );
  await exportForm.getByRole('button', { name: 'Pobierz CSV' }).click();
  const to = exportForm.locator('input[name="to"]');
  await expect(to).toHaveAccessibleDescription(
    /^Jeden plik mieści najwyżej 10\s000 opłaconych zamówień, a w tym okresie jest ich więcej\./,
  );
  await expect(to).toBeFocused();
  await expect(exportForm.getByRole('alert')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${SETTINGS}`));
  await page.unroute(csvRoute);
});

test('a document the service refused shows why, and "Ponów" issues it once the service takes it', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(180_000);
  await signInAsAnna(page, baseURL);
  const buyer = newStudent(run, 'odrzucona');
  const company = `Firma Odrzucona ${run}`;
  await rejectNewDocuments(request, true);
  try {
    const companyBuyer = await checkout(browser, baseURL);
    await fillBuyer(companyBuyer, { email: buyer.email, name: 'Jan Odrzucony' });
    await fillCompany(companyBuyer, company);
    const { order } = await pay(companyBuyer);

    // Filtered to what was not issued: the reason is the module's, never the service's own words.
    await expectDocuments(
      page,
      buyer.email,
      async (rows) => {
        await expect(rows).toContainText('Nie wystawiono', { timeout: 1_000 });
        await expect(rows).toContainText(
          'Serwis do faktur odrzucił dokument. Sprawdź ustawienia konta w serwisie i spróbuj ponownie.',
          { timeout: 1_000 },
        );
      },
      `${SETTINGS}?documents=failed`,
    );
    await expect(region(page, 'Dokumenty').getByRole('combobox', { name: 'Status' })).toHaveValue(
      'failed',
    );
    const table = region(page, 'Dokumenty').getByRole('table', {
      name: 'Dokumenty z programu do faktur',
    });
    await expect(table.getByRole('rowheader', { name: `#${order}` })).toBeVisible();
    await rejectNewDocuments(request, false);
    const retry = region(page, 'Dokumenty').getByRole('button', {
      name: `Ponów: Faktura bez numeru do zamówienia #${order}`,
    });
    await hydrated(retry);
    await retry.click();
    await expect(
      page.getByText('Ponowiono. Status zmieni się, gdy program do faktur odpowie.'),
    ).toBeVisible();
    // The retried row loses its button: the focus goes to the section's heading.
    await expect(page.getByRole('heading', { name: 'Dokumenty', exact: true })).toBeFocused();
  } finally {
    await rejectNewDocuments(request, false);
  }
  await expectDocuments(page, buyer.email, async (rows) => {
    await expect(rows).toContainText('Wystawiona', { timeout: 1_000 });
    await expect(rows).toContainText('E-mail: Wysłany do kupującego', { timeout: 1_000 });
  });
  expect(await fakturowniaDocuments(request, company)).toHaveLength(1);

  // The filter shows the status asked for at once, while the list is read for it.
  const filter = region(page, 'Dokumenty').getByRole('combobox', { name: 'Status' });
  await hydrated(filter);
  await filter.selectOption('issued');
  await expect(filter).toHaveValue('issued');
  await expect(page).toHaveURL(/documents=issued/);
  await expect(filter).toHaveValue('issued');

  // The filter's empty result offers the whole list back.
  await page.goto(`${SETTINGS}?documents=pending#documents`);
  const documents = region(page, 'Dokumenty');
  const showAll = documents.getByRole('button', { name: 'Pokaż wszystkie' });
  if ((await showAll.count()) > 0) {
    await hydrated(showAll);
    await showAll.click();
    await expect(page).toHaveURL(/\/admin\/settings\/payments#documents$/);
    await expect(documents.getByRole('row').filter({ hasText: buyer.email })).toBeVisible();
  }
});

test('a document inFakt may have created waits until the creator checks there, then "Ponów" issues it once', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(240_000);
  await signInAsAnna(page, baseURL);
  await openSettings(page);
  const service = region(page, 'Program do faktur');
  await service.getByRole('button', { name: 'Zmień dane dostępu' }).click();
  await service.getByRole('radio', { name: /^inFakt/ }).click();
  await service.getByLabel('Klucz API').fill(FAKE_CONNECTIONS.infakt.apiKey);
  await service.getByRole('button', { name: 'Połącz', exact: true }).click();
  await expect(service).toContainText('Połączono: inFakt');
  const buyer = newStudent(run, 'niepewna');
  const company = `Firma Niepewna ${run}`;
  try {
    // inFakt cannot be asked by our key whether it created a document: an answer in doubt is never sent again alone.
    expect((await request.post(`${INFAKT}/test/ambiguous`)).ok()).toBe(true);
    const companyBuyer = await checkout(browser, baseURL);
    await fillBuyer(companyBuyer, { email: buyer.email, name: 'Ewa Niepewna' });
    await fillCompany(companyBuyer, company);
    const { order } = await pay(companyBuyer);

    await expectDocuments(
      page,
      buyer.email,
      async (rows) => {
        await expect(rows).toContainText('Nie wystawiono', { timeout: 1_000 });
        await expect(rows).toContainText(
          'Nie wiadomo, czy serwis do faktur utworzył dokument. Sprawdź w serwisie, czy go wystawił, zanim ponowisz.',
          { timeout: 1_000 },
        );
      },
      `${SETTINGS}?documents=failed`,
    );
    const retry = region(page, 'Dokumenty').getByRole('button', {
      name: `Ponów: Faktura bez numeru do zamówienia #${order}`,
    });
    await hydrated(retry);
    await retry.click();
    const confirm = page.getByRole('dialog', { name: 'Ponowić: Faktura bez numeru?' });
    await expect(confirm).toHaveAccessibleDescription(
      /Sprawdź w inFakt, czy dokument nie został już wystawiony/,
    );
    const checked = confirm.getByRole('checkbox', {
      name: 'Sprawdzono w inFakt: tego dokumentu tam nie ma',
    });
    await confirm.getByRole('button', { name: 'Ponów', exact: true }).click();
    await expect(checked).toHaveAccessibleDescription(
      'Potwierdź, że dokumentu nie ma w programie do faktur.',
    );
    await expect(checked).toBeFocused();
    await expectAccessible(page, 'retry confirmation dialog');
    // Cancelled: the focus goes back to the row's "Ponów"; nothing was sent.
    await confirm.getByRole('button', { name: 'Anuluj' }).click();
    await expect(retry).toBeFocused();
    await retry.click();
    await expect(checked).not.toBeChecked();
    await checked.click();
    await confirm.getByRole('button', { name: 'Ponów', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(
      page.getByText('Ponowiono. Status zmieni się, gdy program do faktur odpowie.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Dokumenty', exact: true })).toBeFocused();
    await expectDocuments(page, buyer.email, async (rows) => {
      await expect(rows).toContainText('Wystawiona', { timeout: 1_000 });
    });
    const issued = (await (await request.get(`${INFAKT}/test/documents`)).json()) as Record<
      string,
      unknown
    >[];
    expect(issued.filter((document) => document.client_company_name === company)).toHaveLength(1);
  } finally {
    // Fakturownia again for the specs after this one.
    await connectFakturownia(page);
  }
});

test('the data export carries the invoicing data, never the service’s keys', async ({
  page,
  baseURL,
}) => {
  await signInAsAnna(page, baseURL);
  await page.goto('/admin/settings/data');
  const exportButton = page.getByRole('button', { name: 'Pobierz dane (JSON)' });
  await hydrated(exportButton);
  const downloading = page.waitForEvent('download');
  await exportButton.click();
  const text = await readFile((await (await downloading).path()) ?? '', 'utf8');
  const exported = JSON.parse(text) as {
    platform: {
      invoicing: {
        connection: { provider: string; account: string | null } | null;
        settings: { defaultRate: string };
        buyers: { kind: string; name?: string }[];
        documents: { kind: string; status: string }[];
      };
    };
  };
  const { invoicing } = exported.platform;
  expect(invoicing.connection).toMatchObject({ provider: 'fakturownia', account: 'akademia-anny' });
  expect(invoicing.settings.defaultRate).toBe('23');
  expect(invoicing.buyers).toContainEqual(
    expect.objectContaining({ kind: 'company', name: COMPANY }),
  );
  expect(invoicing.documents.length).toBeGreaterThan(0);
  expect(text).not.toContain(FAKE_CONNECTIONS.fakturownia.apiToken);
});
