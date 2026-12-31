import { randomUUID } from 'node:crypto';
import { FAKE_KEYS } from '@openeduro/mailing/testing';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  addStudent,
  courseForSale,
  demoStudentArea,
  expectAccessible,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN 4b mailing (ADR 0048) on the demo platform: "Integracje" with the mailing service, and a student's consent that
// follows it both ways. Both services are the stub e2e/stubs/mailing.ts; the worker sends in the background.
test.describe.configure({ mode: 'serial' });
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const STUB = `http://localhost:${process.env.E2E_MAILING_PORT ?? 3107}`;
const SETTINGS = '/admin/settings/integrations';
const section = (page: Page) => page.getByRole('region', { name: 'Mailing', exact: true });

async function personAt(request: APIRequestContext, email: string): Promise<unknown> {
  return (await request.get(`${STUB}/test/person?email=${encodeURIComponent(email)}`)).json();
}

async function disconnect(page: Page): Promise<void> {
  const leave = section(page).getByRole('button', { name: 'Rozłącz' });
  await hydrated(leave);
  await leave.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Rozłącz' }).click();
  await expect(section(page).getByRole('radio', { name: /^Brak/ })).toBeChecked();
}

/** The settings with no service connected, whatever an earlier run left. */
async function openUnconnected(page: Page): Promise<void> {
  await page.goto(SETTINGS);
  if (await section(page).getByRole('button', { name: 'Rozłącz' }).isVisible()) {
    await disconnect(page);
  }
  await hydrated(section(page).getByRole('radio', { name: /^MailerLite/ }));
}

test('the owner tests and connects ActiveCampaign with one of its lists, and disconnects it', async ({
  page,
  baseURL,
}) => {
  await signInAsAnna(page, baseURL);
  await openUnconnected(page);
  const form = section(page);
  await expect(form.getByRole('button', { name: 'Połącz', exact: true })).toHaveCount(0);
  await expectAccessible(page, 'mailing, nothing connected');

  await form.getByRole('radio', { name: /^ActiveCampaign/ }).click();
  await form.getByRole('button', { name: 'Połącz', exact: true }).click();
  const account = form.getByRole('textbox', { name: 'Adres konta' });
  const key = form.getByLabel('Klucz API');
  const list = form.getByRole('combobox', { name: 'Lista' });
  await expect(account).toBeFocused();
  await expect(account).toHaveAccessibleDescription('Podaj adres konta ActiveCampaign.');
  await expect(list).toHaveAccessibleDescription('Przetestuj połączenie i wybierz listę.');
  await expectAccessible(page, 'mailing with errors');

  const { account: name, apiKey } = FAKE_KEYS.activecampaign;
  await account.fill(`https://${name}.api-us1.com`);
  await key.fill('zly-klucz');
  const testKey = form.getByRole('button', { name: 'Testuj połączenie' });
  await testKey.click();
  await expect(key).toHaveAccessibleDescription(
    'Dostawca nie przyjął tego klucza. Skopiuj go jeszcze raz.',
  );
  await key.fill(apiKey);
  await testKey.click();
  await expect(form.getByRole('status').filter({ hasText: 'Połączenie działa' })).toBeVisible();
  await list.selectOption({ label: 'Newsletter' });
  await form.getByRole('button', { name: 'Połącz', exact: true }).click();
  await expect(form.getByText('Połączono: ActiveCampaign')).toBeVisible();
  await expect(form.getByText('Lista: Newsletter')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Zmień dane dostępu' })).toBeFocused();
  await expect(page.locator('body')).not.toContainText(apiKey);
  await expectAccessible(page, 'mailing connected');
  await disconnect(page);
});

test('a student’s consent goes to MailerLite, and unsubscribing there withdraws it here', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(150_000);
  const area = demoStudentArea(baseURL);
  await signInAsAnna(page, baseURL);
  await openUnconnected(page);
  const form = section(page);
  await form.getByRole('radio', { name: /^MailerLite/ }).click();
  await form.getByLabel('Klucz API').fill(FAKE_KEYS.mailerlite.apiKey);
  await form.getByRole('button', { name: 'Połącz', exact: true }).click();
  await expect(form.getByText('Połączono: MailerLite')).toBeVisible();

  const student = newStudent(run, 'mailing');
  const courseId = await courseForSale(page, `Kurs z mailingiem ${run}`, `mailing-${run}`);
  await addStudent(page, courseId, student.email);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/account`);
  const consent = learner.getByRole('checkbox', { name: /nowości i oferty/ });
  await hydrated(consent);
  await expect(consent).not.toBeChecked();
  expect(await personAt(request, student.email)).toBeNull();
  await consent.click();
  await expect
    .poll(() => personAt(request, student.email), { timeout: 30_000 })
    .toMatchObject({ state: 'active' });

  const left = await request.post(
    `${STUB}/test/unsubscribe?email=${encodeURIComponent(student.email)}`,
  );
  expect(await left.json()).toEqual({ status: 200 });
  await expect(async () => {
    await learner.reload();
    await expect(consent).not.toBeChecked({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });

  // Agreed again, by their own tick.
  await hydrated(consent);
  await consent.click();
  await expect
    .poll(() => personAt(request, student.email), { timeout: 30_000 })
    .toMatchObject({ state: 'active' });
  await page.goto(SETTINGS);
  await disconnect(page);
  expect(await personAt(request, student.email)).toMatchObject({ state: 'active' });
});
