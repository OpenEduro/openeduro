import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN Phase 5, bookings (ADR 0058) on the demo platform: the open hours and the meeting types (mockup Availability),
// the public booking page (BookingPage), its payment through the Stripe stub, the student's meetings (StudentBookings)
// and the creator's list (Bookings). One calendar serves every type, so the tests take turns, and each books the first
// free time it finds. Every type and client is this run's own.
test.use({ locale: 'pl-PL', timezoneId: 'Europe/Warsaw' });
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const run = randomUUID().slice(0, 8);
const LINK = `https://meet.example.com/${run}`;
const FREE = `Rozmowa ${run}`;
const PAID = `Konsultacja ${run}`;
const WEEKDAYS = ['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];

const button = (scope: Page | Locator, name: string | RegExp): Locator =>
  scope.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
const textbox = (scope: Page | Locator, name: string | RegExp): Locator =>
  scope.getByRole('textbox', { name });
const freeDays = (scope: Page | Locator) => button(scope, /, \d+ woln/);
const times = (scope: Page | Locator) =>
  scope.getByRole('group', { name: /^Wolne godziny · / }).getByRole('radio');

/** Chooses a free day and its first time; returns the time as the page says it: "10:00". */
async function pickTime(scope: Page | Locator, day = 0): Promise<string> {
  await freeDays(scope).nth(day).click();
  const first = times(scope).first();
  const time = (await first.getAttribute('value')) ?? '';
  await first.check();
  return time;
}

/** Every day of the week open all day, whatever an earlier run left. */
async function openWeek(page: Page): Promise<void> {
  await page.goto('/admin/bookings/availability');
  await hydrated(button(page, 'Zapisz zmiany'));
  for (const day of WEEKDAYS) {
    const open = page.getByRole('checkbox', { name: day });
    if (!(await open.isChecked())) await open.click();
  }
  await page.getByLabel('Poniedziałek, od (1)').fill('08:00');
  await button(page, 'Zapisz zmiany').click();
  await expect(page.getByText('Zapisano dostępność.')).toBeVisible();
}

async function addType(page: Page, name: string, price: string): Promise<void> {
  await button(page, '+ Nowy typ').click();
  const dialog = page.getByRole('dialog', { name: 'Nowy typ spotkania' });
  await textbox(dialog, 'Nazwa spotkania').fill(name);
  await dialog.getByRole('radio', { name: '30 min' }).click();
  await textbox(dialog, 'Cena').fill(price);
  await textbox(dialog, 'Link do spotkania').fill(LINK);
  await button(dialog, 'Dodaj typ').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Dodano typ „${name}”.`)).toBeVisible();
}

const slugOf = (name: string) => name.toLowerCase().replace(' ', '-');

/** The booking page of a type, for somebody with a browser of their own. */
async function bookingPage(visitor: Page, area: string, name: string): Promise<void> {
  await visitor.goto(`${area}/booking/${slugOf(name)}`);
  await expect(visitor.getByRole('radio', { name: new RegExp(`^${name}`) })).toBeChecked();
  await hydrated(button(visitor, /^(Zarezerwuj|Przejdź do płatności)/));
}

async function guestDetails(visitor: Page, client: { email: string; name: string }) {
  await textbox(visitor, 'Imię i nazwisko').fill(client.name);
  await textbox(visitor, 'E-mail').fill(client.email);
  await visitor.getByRole('checkbox', { name: /^Akceptuję zasady/ }).click();
}

const meetings = (page: Page) => page.getByRole('region', { name: 'Spotkania' });
const guest = newStudent(run, 'klientka');
const payer = newStudent(run, 'placaca');
const PAYER = `Ewa ${run}`;

/** Waits for the email about the client's meeting, signs them in and opens their meetings; returns the email. */
async function openMeetings(
  client: Page,
  request: APIRequestContext,
  area: string,
  email: string,
  subject: RegExp,
): Promise<string> {
  const message = await emailWithSubject(request, email, subject);
  await signInWithLink(client, request, area, email);
  await client.goto(`${area}/learn/bookings`);
  await expect(client.getByRole('heading', { level: 1 })).toHaveText('Spotkania');
  return message.text;
}

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('the creator sets the open hours and the meeting types', async ({ page }) => {
  await openWeek(page);
  // A second range of a day has to follow the first.
  await button(page, 'Dodaj godziny: Poniedziałek').click();
  await expect(page.getByLabel('Poniedziałek, od (2)')).toBeFocused();
  await page.getByLabel('Poniedziałek, od (2)').fill('16:00');
  await page.getByLabel('Poniedziałek, do (2)').fill('18:00');
  await button(page, 'Zapisz zmiany').click();
  await expect(page.getByLabel('Poniedziałek, od (2)')).toHaveAccessibleDescription(
    'Te godziny nachodzą na wcześniejsze.',
  );
  await expectAccessible(page, 'availability with an error');
  await button(page, 'Usuń godziny: Poniedziałek (2)').click();
  await button(page, 'Zapisz zmiany').click();
  await expect(page.getByText('Zapisano dostępność.').first()).toBeVisible();

  await button(page, '+ Nowy typ').click();
  const dialog = page.getByRole('dialog', { name: 'Nowy typ spotkania' });
  await button(dialog, 'Dodaj typ').click();
  await expect(textbox(dialog, 'Nazwa spotkania')).toBeFocused();
  await expect(textbox(dialog, 'Nazwa spotkania')).toHaveAccessibleDescription(
    'To pole jest wymagane.',
  );
  await textbox(dialog, 'Link do spotkania').fill('http://meet.example.com');
  await expect(textbox(dialog, 'Link do spotkania')).toHaveAccessibleDescription(
    'Link musi zaczynać się od https:// i zawierać domenę.',
  );
  await expect(textbox(dialog, /^Pytanie przed spotkaniem/)).toHaveAccessibleDescription(
    /Nie pytaj o zdrowie/,
  );
  await expectAccessible(page, 'new meeting type');
  await button(dialog, 'Anuluj').click();
  await expect(dialog).toBeHidden();
  await addType(page, FREE, '0');
  await addType(page, PAID, '350');
});

test('a visitor books a free meeting with the link in an email, moves it and cancels it', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  await visitor.goto(`${area}/courses`);
  await visitor.getByRole('link', { name: `Umów: ${FREE}` }).click();
  await expect(visitor).toHaveURL(`${area}/booking/${slugOf(FREE)}`);
  await expect(visitor).toHaveTitle(`${FREE} · Akademia Anny`);
  await hydrated(button(visitor, 'Zarezerwuj bezpłatnie'));
  await button(visitor, 'Zarezerwuj bezpłatnie').click();
  await expect(freeDays(visitor).first()).toHaveAccessibleDescription('Wybierz termin.');
  await expect(freeDays(visitor).first()).toBeFocused();
  await expect(textbox(visitor, 'E-mail')).toHaveAccessibleDescription('To pole jest wymagane.');
  await expectAccessible(visitor, 'booking page with errors');
  await pickTime(visitor, 1);
  await guestDetails(visitor, guest);
  await button(visitor, 'Zarezerwuj bezpłatnie').click();
  await expect(
    visitor.getByRole('heading', { name: 'Potwierdź spotkanie w e-mailu' }),
  ).toBeFocused();

  const confirm = await emailWithSubject(request, guest.email, /^Potwierdź spotkanie: /);
  const response = await visitor.goto(confirm.link);
  expect(response?.headers()['x-frame-options']).toBe('DENY');
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  await hydrated(button(visitor, 'Potwierdzam spotkanie'));
  await expectAccessible(visitor, 'confirming a meeting');
  await button(visitor, 'Potwierdzam spotkanie').click();
  await expect(visitor.getByRole('heading', { name: 'Spotkanie potwierdzone' })).toBeFocused();

  // The creator sees the client and hears about the meeting.
  await page.goto('/admin/bookings');
  await page.getByRole('searchbox', { name: 'Szukaj klienta lub typu…' }).fill(guest.name);
  const row = page
    .getByRole('region', { name: 'Rezerwacje' })
    .getByRole('listitem')
    .filter({ hasText: guest.name });
  await expect(row).toContainText(FREE);
  await expect(row).toContainText('Potwierdzona');
  await expectAccessible(page, 'bookings');

  // The client's own list, through the confirmation's link.
  const text = await openMeetings(visitor, request, area, guest.email, /^Potwierdzone: /);
  expect(text).toContain(LINK);
  await expect(visitor.getByRole('navigation', { name: 'Menu kursanta' })).toContainText(
    'Spotkania',
  );
  await expect(
    meetings(visitor).getByRole('link', { name: 'Dołącz do spotkania' }),
  ).toHaveAttribute('href', LINK);
  const file = await visitor.request.get(
    `${area}${await visitor.getByRole('link', { name: /^Dodaj do kalendarza/ }).getAttribute('href')}`,
  );
  expect(file.headers()['content-type']).toBe('text/calendar; charset=utf-8');
  expect(await file.text()).toContain('BEGIN:VEVENT');
  await expectAccessible(visitor, 'student meetings');

  await button(visitor, /^Zmień: /).click();
  const dialog = visitor.getByRole('dialog', { name: 'Zmień spotkanie' });
  await expect(freeDays(dialog).first()).toBeVisible();
  await button(dialog, 'Przełóż spotkanie').click();
  await expect(dialog.getByText('Wybierz nowy termin.')).toBeVisible();
  await pickTime(dialog, 2);
  await expectAccessible(visitor, 'moving a meeting');
  await button(dialog, 'Przełóż spotkanie').click();
  await expect(dialog).toBeHidden();
  await expect(meetings(visitor)).toContainText('Przełożona');
  await emailWithSubject(request, guest.email, /^Nowy termin: /);

  await button(visitor, /^Zmień: /).click();
  await dialog.getByRole('radio', { name: /^Odwołać/ }).click();
  await button(dialog, 'Odwołaj spotkanie').click();
  await expect(dialog).toBeHidden();
  await expect(
    meetings(visitor).getByText('Nie masz nadchodzących spotkań.').first(),
  ).toBeVisible();
  await button(visitor, /^Przeszłe/).click();
  await expect(meetings(visitor)).toContainText('Odwołana');
});

test('a paid meeting is paid on its own, and cancelling it in time gives the money back', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await page.goto('/admin/settings/payments');
  const connect = button(page, /Połącz Stripe|weryfikację w Stripe/);
  if ((await connect.count()) > 0) await connect.click();
  await expect(page.getByText('Połączono · wypłaty aktywne')).toBeVisible();

  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  await bookingPage(visitor, area, PAID);
  await pickTime(visitor, 3);
  const hour = await visitor.getByText(/^Wybrany termin: /).textContent();
  await guestDetails(visitor, { ...payer, name: PAYER });
  await button(visitor, /^Przejdź do płatności \(350,00\szł\)$/).click();
  await expect(visitor).toHaveURL(/\/booking\/pay\//);
  await expect(visitor.getByText(/^Termin jest Twój do /)).toBeVisible();
  const payAddress = visitor.url();

  // The held time is nobody else's.
  const other = await newBrowser(browser, baseURL);
  await bookingPage(other, area, PAID);
  await freeDays(other).nth(3).click();
  await expect(times(other).first()).not.toHaveAccessibleName(hour?.slice(-5) ?? '');

  await hydrated(button(visitor, 'Dalej'));
  await button(visitor, 'Dalej').click();
  const consent = visitor.getByRole('checkbox', { name: /tracę prawo odstąpienia/ });
  await expect(consent).toBeFocused();
  await consent.click();
  await expectAccessible(visitor, 'paying for a meeting');
  await button(visitor, 'Dalej').click();
  await button(visitor, /^Zapłać 350,00\szł$/).click();
  await expect(visitor).toHaveURL(/\/thank-you\?session_id=cs_/);
  await expect(visitor.getByText(`Spotkanie: ${PAID}`)).toBeVisible();

  await openMeetings(visitor, request, area, payer.email, /^Potwierdzone: /);
  await expect(meetings(visitor)).toContainText('Opłacona');
  await visitor.goto(payAddress);
  await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Spotkanie jest umówione');

  await visitor.goto(`${area}/learn/bookings`);
  await hydrated(button(visitor, /^Zmień: /));
  await button(visitor, /^Zmień: /).click();
  const dialog = visitor.getByRole('dialog', { name: 'Zmień spotkanie' });
  await dialog.getByRole('radio', { name: /^Odwołać/ }).click();
  await expect(dialog).toContainText('dostaniesz pełny zwrot');
  await button(dialog, 'Odwołaj spotkanie').click();
  await expect(visitor.getByText('Płatność zostanie zwrócona.')).toBeVisible();

  await page.goto('/admin/orders');
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('listitem').filter({ hasText: PAYER })).toContainText('Zwrócone', {
      timeout: 2_000,
    });
  }).toPass({ timeout: 30_000 });
});

test('a package of meetings is a product; its meetings are booked without paying again', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Pakiet ${run}`;
  const slug = `pakiet-${run}`;
  await page.goto('/admin/products/new?kind=meetings');
  await hydrated(button(page, 'Utwórz produkt'));
  await textbox(page, 'Nazwa').fill(title);
  await textbox(page, 'Adres').fill(slug);
  await button(page, 'Utwórz produkt').click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}$/);
  await hydrated(button(page, 'Zapisz produkt'));
  await page
    .getByRole('combobox', { name: 'Typ spotkania' })
    .selectOption({ label: `${PAID} · 30 min` });
  await textbox(page, 'Liczba spotkań').fill('2');
  await page.getByRole('textbox', { name: 'Cena', exact: true }).fill('600');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('active');
  await button(page, 'Zapisz produkt').click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();

  const area = demoStudentArea(baseURL);
  const buyer = await newBrowser(browser, baseURL);
  const person = newStudent(run, 'pakiet');
  await buyer.goto(`${area}/products/${slug}`);
  await expect(buyer.getByText(`2 × ${PAID} (30 min)`)).toBeVisible();
  await buyer.goto(`${area}/checkout?add=product:${slug}`);
  await hydrated(button(buyer, 'Dalej'));
  await textbox(buyer, 'E-mail').fill(person.email);
  await textbox(buyer, 'Imię i nazwisko').fill('Ala Pakietowa');
  await buyer.getByRole('checkbox', { name: /tracę prawo odstąpienia/ }).click();
  await button(buyer, 'Dalej').click();
  await button(buyer, /^Zapłać 600,00\szł$/).click();
  await expect(buyer.getByRole('heading', { level: 1 })).toHaveText('Dziękujemy, Ala!');
  const access = await emailWithSubject(
    request,
    person.email,
    new RegExp(`^Masz dostęp: ${title}$`),
  );
  await buyer.goto(access.link);
  await buyer.goto(`${area}/learn/bookings`);
  await expect(buyer.getByText('Do wykorzystania: 2 z 2')).toBeVisible();
  await buyer.getByRole('link', { name: `Umów spotkanie z pakietu: ${title}` }).click();
  await hydrated(button(buyer, 'Zarezerwuj z pakietu'));
  await pickTime(buyer, 4);
  await buyer.getByRole('checkbox', { name: /^Akceptuję zasady/ }).click();
  await button(buyer, 'Zarezerwuj z pakietu').click();
  await expect(buyer.getByRole('heading', { name: 'Spotkanie umówione' })).toBeFocused();
  await buyer.getByRole('link', { name: 'Moje spotkania' }).click();
  await expect(buyer.getByText('Do wykorzystania: 1 z 2')).toBeVisible();
  await expect(meetings(buyer)).toContainText('pakiet 1/2');
  // The home leads to both.
  await buyer.goto(`${area}/learn`);
  await expect(meetings(buyer)).toContainText('Najbliższe spotkanie');

  // The creator cancels: the meeting goes back to the package.
  await page.goto('/admin/bookings');
  await page.getByRole('searchbox', { name: 'Szukaj klienta lub typu…' }).fill('Pakietowa');
  await button(page, /^Zmień: Ala Pakietowa/).click();
  const dialog = page.getByRole('dialog', { name: 'Zmień spotkanie' });
  await dialog.getByRole('radio', { name: /^Odwołać/ }).click();
  await textbox(dialog, /^Powód/).fill('Choroba prowadzącej');
  await button(dialog, 'Odwołaj spotkanie').click();
  await expect(page.getByText('Spotkanie odwołane i zwrócone do pakietu.')).toBeVisible();
  const note = await emailWithSubject(request, person.email, /^Odwołane: /);
  expect(note.text).toContain('Choroba prowadzącej');
  await buyer.goto(`${area}/learn/bookings`);
  await expect(buyer.getByText('Do wykorzystania: 2 z 2')).toBeVisible();
});

/** What happens at Google and Zoom themselves (e2e/stubs/calendars.ts). */
const services = `http://localhost:${process.env.E2E_CALENDARS_PORT ?? '3108'}/test`;
const GOOGLE = `kalendarz-${run}@example.com`;
const MEET = `Meet ${run}`;
const ZOOM = `Zoom ${run}`;

const atService = (path: string, params: Record<string, string> = {}) =>
  `${services}/${path}?${new URLSearchParams(params)}`;

/** Books the first free time of a free type as a guest, and confirms it with the link in the email. */
async function bookAsGuest(
  visitor: Page,
  request: APIRequestContext,
  area: string,
  name: string,
  client: { email: string; name: string },
): Promise<void> {
  await bookingPage(visitor, area, name);
  await pickTime(visitor);
  await guestDetails(visitor, client);
  await button(visitor, 'Zarezerwuj bezpłatnie').click();
  await expect(
    visitor.getByRole('heading', { name: 'Potwierdź spotkanie w e-mailu' }),
  ).toBeFocused();
  const confirm = await emailWithSubject(request, client.email, /^Potwierdź spotkanie: /);
  await visitor.goto(confirm.link);
  await hydrated(button(visitor, 'Potwierdzam spotkanie'));
  await button(visitor, 'Potwierdzam spotkanie').click();
  await expect(visitor.getByRole('heading', { name: 'Spotkanie potwierdzone' })).toBeFocused();
}

/** The creator's list narrowed to one client. */
async function findBooking(page: Page, client: { name: string }): Promise<Locator> {
  await page.goto('/admin/bookings');
  await page.getByRole('searchbox', { name: 'Szukaj klienta lub typu…' }).fill(client.name);
  return page
    .getByRole('region', { name: 'Rezerwacje' })
    .getByRole('listitem')
    .filter({ hasText: client.name });
}

const connection = (page: Page, name: string) =>
  page
    .getByRole('region', { name: 'Kalendarz i spotkania' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });

test('Google closes busy times and gives a meeting its own link, and a lost permission shows', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  await visitor.goto(`${area}/booking/${slugOf(FREE)}`);
  const firstFree = (await freeDays(visitor).first().getAttribute('aria-label')) ?? '';
  expect(firstFree).not.toBe('');

  // Nobody can send a creator back with a code they did not ask for.
  await page.goto('/api/calendar/google?code=stolen&state=made-up');
  await expect(page.getByRole('alert').filter({ hasText: 'w innej przeglądarce' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/settings\/integrations$/);

  const DAY = 24 * 60 * 60 * 1000;
  await request.post(atService('account', { email: GOOGLE }));
  await request.post(
    atService('busy', {
      email: GOOGLE,
      from: new Date().toISOString(),
      until: new Date(Date.now() + 4 * DAY).toISOString(),
    }),
  );
  await hydrated(button(page, 'Połącz Zoom'));
  await button(page, 'Połącz z Google').click();
  await expect(page.getByText('Kalendarz Google połączony.', { exact: false })).toBeVisible();
  const google = connection(page, 'Google Calendar i Meet');
  await expect(google).toContainText(GOOGLE);
  await expectAccessible(page, 'connected calendar');

  await page.goto('/admin/bookings/availability');
  await expect(page.getByText(`Google Calendar połączony (${GOOGLE})`)).toBeVisible();
  await hydrated(button(page, '+ Nowy typ'));
  await button(page, '+ Nowy typ').click();
  const dialog = page.getByRole('dialog', { name: 'Nowy typ spotkania' });
  await expect(dialog.getByRole('radio', { name: 'Google Meet' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Zoom' })).toBeDisabled();
  await expect(textbox(dialog, 'Link do spotkania')).toHaveCount(0);
  await textbox(dialog, 'Nazwa spotkania').fill(MEET);
  await dialog.getByRole('radio', { name: '30 min' }).click();
  await textbox(dialog, 'Cena').fill('0');
  await expectAccessible(page, 'meeting type with places');
  await button(dialog, 'Dodaj typ').click();
  await expect(dialog).toBeHidden();

  // The busy days are gone from the page.
  await bookingPage(visitor, area, MEET);
  await expect(freeDays(visitor).first()).toBeVisible();
  expect(await freeDays(visitor).first().getAttribute('aria-label')).not.toBe(firstFree);

  const client = newStudent(run, 'meet');
  await bookAsGuest(visitor, request, area, MEET, client);
  const text = await openMeetings(visitor, request, area, client.email, /^Potwierdzone: /);
  const link = /https:\/\/meet\.google\.com\/fake-\d+/.exec(text)?.[0] ?? '';
  expect(link).not.toBe('');
  await expect(
    meetings(visitor).getByRole('link', { name: 'Dołącz do spotkania' }),
  ).toHaveAttribute('href', link);
  const events = async () =>
    (
      (await (await request.get(atService('meetings'))).json()) as {
        google: { summary: string; status: string }[];
      }
    ).google.filter(({ summary }) => summary.includes(client.name));
  expect(await events()).toMatchObject([
    { summary: `${MEET}: ${client.name}`, status: 'confirmed' },
  ]);

  // The creator takes the permission back at Google: bookings go on, and the panel says what is wrong.
  await request.post(atService('take-back', { email: GOOGLE }));
  const late = newStudent(run, 'bezlinku');
  const other = await newBrowser(browser, baseURL);
  await bookAsGuest(other, request, area, MEET, late);
  const without = await openMeetings(other, request, area, late.email, /^Potwierdzone: /);
  expect(without).toContain('Link do spotkania wyślemy w osobnym e-mailu.');
  await expect(meetings(other)).toContainText('Link przyślemy e-mailem');
  const row = await findBooking(page, late);
  await expect(row).toContainText('Brak linku');
  await expectAccessible(page, 'booking without a link');
  await page.goto('/admin/settings/integrations');
  await expect(google).toContainText('Nie działa');
  await expect(page.getByText(/^1 nadchodzące spotkanie czeka na zapis/)).toBeVisible();

  // Connected again, the client gets the link.
  await hydrated(button(page, 'Zmień klucze').or(button(page, 'Połącz Zoom')));
  await button(google, 'Połącz ponownie').click();
  await expect(google).toContainText('Połączono');
  const news = await emailWithSubject(request, late.email, /^Link do spotkania: /);
  expect(news.text).toContain('https://meet.google.com/fake-');

  // Cancelled here, the meeting leaves the calendar.
  await findBooking(page, client);
  await button(page, new RegExp(`^Zmień: ${client.name}`)).click();
  const change = page.getByRole('dialog', { name: 'Zmień spotkanie' });
  await change.getByRole('radio', { name: /^Odwołać/ }).click();
  await button(change, 'Odwołaj spotkanie').click();
  await expect(change).toBeHidden();
  await expect.poll(async () => (await events())[0]?.status, { timeout: 30_000 }).toBe('cancelled');
});

test('Zoom takes the creator’s own keys and is not disconnected while a type needs it', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  await page.goto('/admin/settings/integrations');
  await hydrated(button(page, 'Połącz Zoom'));
  await button(page, 'Połącz Zoom').click();
  const keys = page.getByRole('dialog', { name: 'Połącz Zoom' });
  await button(keys, 'Połącz').click();
  await expect(textbox(keys, 'Account ID')).toBeFocused();
  await expect(textbox(keys, 'Account ID')).toHaveAccessibleDescription('To pole jest wymagane.');
  await expectAccessible(page, 'Zoom keys with errors');
  await textbox(keys, 'Account ID').fill('zoom-test-account');
  await textbox(keys, 'Client ID').fill('zoom-test-client');
  await keys.getByLabel('Client Secret').fill('not-the-secret');
  await button(keys, 'Połącz').click();
  await expect(keys.getByRole('alert')).toContainText('Zoom nie przyjął tych danych.');
  await keys.getByLabel('Client Secret').fill('zoom-test-secret');
  await button(keys, 'Połącz').click();
  await expect(keys).toBeHidden();
  const zoom = connection(page, 'Zoom');
  await expect(zoom).toContainText('Połączono');
  await expect(button(page, 'Zmień klucze')).toBeFocused();

  await page.goto('/admin/bookings/availability');
  await hydrated(button(page, '+ Nowy typ'));
  await button(page, '+ Nowy typ').click();
  const dialog = page.getByRole('dialog', { name: 'Nowy typ spotkania' });
  await textbox(dialog, 'Nazwa spotkania').fill(ZOOM);
  await textbox(dialog, 'Cena').fill('0');
  await dialog.getByRole('radio', { name: 'Zoom' }).click();
  await button(dialog, 'Dodaj typ').click();
  await expect(dialog).toBeHidden();

  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  const client = newStudent(run, 'zoom');
  await bookAsGuest(visitor, request, area, ZOOM, client);
  const mail = await emailWithSubject(request, client.email, /^Potwierdzone: /);
  expect(mail.text).toMatch(/https:\/\/zoom\.us\/j\/\d+/);

  // Both services are in use; once their types have another place, they can go.
  await page.goto('/admin/settings/integrations');
  await hydrated(button(page, 'Zmień klucze'));
  await button(page, 'Odłącz: Zoom').click();
  const leave = page.getByRole('dialog', { name: 'Odłączyć Zoom?' });
  await button(leave, 'Odłącz').click();
  await expect(leave.getByRole('alert')).toContainText('Któryś typ spotkania nadal używa');
  await button(leave, 'Anuluj').click();
  await expect(button(page, 'Odłącz: Zoom')).toBeFocused();

  await page.goto('/admin/bookings/availability');
  for (const name of [MEET, ZOOM]) {
    await hydrated(button(page, `Edytuj: ${name}`));
    await button(page, `Edytuj: ${name}`).click();
    const edit = page.getByRole('dialog', { name: `Typ spotkania: ${name}` });
    await edit.getByRole('radio', { name: 'Własny link' }).click();
    await textbox(edit, 'Link do spotkania').fill(LINK);
    await button(edit, 'Zapisz zmiany').click();
    await expect(edit).toBeHidden();
  }
  await page.goto('/admin/settings/integrations');
  await hydrated(button(page, 'Zmień klucze'));
  await button(page, 'Połącz ponownie').click();
  const connected = page.getByText('Kalendarz Google połączony.', { exact: false });
  await expect(page.locator(':focus')).toContainText('Kalendarz Google połączony.');
  for (const name of ['Google Calendar i Meet', 'Zoom']) {
    await hydrated(button(page, 'Połącz Zoom').or(button(page, 'Zmień klucze')));
    await button(page, `Odłącz: ${name}`).click();
    await button(page.getByRole('dialog', { name: `Odłączyć ${name}?` }), 'Odłącz').click();
    await expect(page.getByText(`Odłączono: ${name}.`)).toBeVisible();
    await expect(page.getByRole('heading', { name, exact: true })).toBeFocused();
  }
  await expect(button(page, 'Połącz z Google')).toBeVisible();
  // What was said on the way back from Google is not said again once it is no longer true.
  await expect(connected).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/settings\/integrations$/);
});

test('a type closed for booking is gone from the catalogue and its address', async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto('/admin/bookings/availability');
  for (const name of [FREE, PAID, MEET, ZOOM]) {
    await hydrated(button(page, `Więcej: ${name}`));
    await button(page, `Więcej: ${name}`).click();
    await page.getByRole('menuitem', { name: 'Wyłącz rezerwowanie' }).click();
    await expect(page.getByText(`„${name}”: rezerwowanie wyłączone.`)).toBeVisible();
  }
  const area = demoStudentArea(baseURL);
  const visitor = await newBrowser(browser, baseURL);
  await visitor.goto(`${area}/courses`);
  await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(visitor.getByRole('link', { name: `Umów: ${FREE}` })).toHaveCount(0);
  const response = await visitor.goto(`${area}/booking/${slugOf(FREE)}`);
  expect(response?.status()).toBe(404);
});
