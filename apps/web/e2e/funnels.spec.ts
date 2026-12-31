import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  addStudent,
  courseForSale,
  dayFromToday,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  fileProduct,
  hydrated,
  newBrowser,
  newStudent,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN 4b, FunnelsList and the canvas editor (ADR 0050) on the demo platform. How people go through a funnel is tested
// with the module (`modules/funnels`, `packages/app`).
test.use({ locale: 'pl-PL', viewport: { width: 1440, height: 900 } });

const canvas = (page: Page) => page.getByRole('main');
const node = (page: Page, name: string | RegExp) =>
  canvas(page).locator('[data-funnel-node]').filter({ hasText: name });
const panel = (page: Page, title: string | RegExp) => page.getByRole('region', { name: title });
const row = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
const saved = (page: Page) => page.getByRole('banner').getByText(/^Zapisano/);
/** The steps' titles in reading order. */
const titles = (page: Page) =>
  canvas(page)
    .locator('[data-funnel-node^="step:"]')
    .evaluateAll((all) => all.map((each) => each.children[1]?.children[1]?.textContent ?? ''));

async function newFunnel(page: Page, name: string, template: RegExp): Promise<void> {
  await page.goto('/admin/funnels');
  const create = page.getByRole('button', { name: /^(\+ Nowy lejek|Utwórz lejek)$/ }).first();
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy lejek' });
  await dialog.getByRole('textbox', { name: 'Nazwa lejka' }).fill(name);
  await dialog.getByRole('radio', { name: template }).click();
  await dialog.getByRole('button', { name: 'Utwórz lejek' }).click();
  await expect(page).toHaveURL(/\/admin\/funnels\/[0-9a-f-]{36}\/edit$/);
  await hydrated(page.getByRole('button', { name: 'Opublikuj' }));
}

async function addStep(page: Page, place: string | RegExp, type: string): Promise<void> {
  await page.getByRole('button', { name: place }).click();
  await page.getByRole('menuitem', { name: type, exact: true }).click();
}

/** A published sales page of a product. */
async function salesPage(page: Page, name: string, product: string): Promise<void> {
  await page.goto('/admin/pages');
  const create = page.getByRole('button', { name: '+ Nowa strona' });
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(name);
  await dialog.getByRole('combobox', { name: 'Kurs lub produkt' }).selectOption({ label: product });
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(page).toHaveURL(/\/admin\/pages\/[0-9a-f-]{36}\/edit$/);
  const publish = page.getByRole('button', { name: 'Opublikuj', exact: true });
  await hydrated(publish);
  await publish.click();
  await expect(page.getByText('Opublikowana', { exact: true })).toBeVisible();
}

test('a funnel from the template: what is missing, publishing, pausing, copying and deleting', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180_000);
  const run = randomUUID().slice(0, 8);
  const name = `Ebook ${run}`;
  await signInAsAnna(page, baseURL);
  await fileProduct(page, `Darmowy ${run}`, '0');
  await fileProduct(page, `Płatny ${run}`, '49');
  await salesPage(page, `Oferta ${run}`, `Płatny ${run}`);

  // The dialog asks for a name.
  await page.goto('/admin/funnels');
  const create = page.getByRole('button', { name: /^(\+ Nowy lejek|Utwórz lejek)$/ }).first();
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy lejek' });
  await dialog.getByRole('button', { name: 'Utwórz lejek' }).click();
  const field = dialog.getByRole('textbox', { name: 'Nazwa lejka' });
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription('To pole jest wymagane.');
  await expectAccessible(page, 'new funnel dialog');

  await newFunnel(page, name, /^Darmowy materiał/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  expect(await titles(page)).toEqual([
    'Wpisz tag',
    'Czekaj 2 dni',
    'Wybierz stronę, kurs lub produkt',
    'Wybierz warunek',
    'Wpisz tag',
  ]);

  // Publishing names what is missing, marks it and opens the first place.
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nie można opublikować' })).toHaveText(
    'Nie można opublikować: 5 miejsc wymaga poprawy. Są oznaczone na czerwono.',
  );
  const entry = page.getByRole('group', { name: 'Kursy i produkty na wejściu' });
  await expect(entry.getByRole('checkbox').first()).toBeFocused();
  await expect(entry).toHaveAccessibleDescription(/Wybierz, co otwiera lejek\.$/);
  await expect(canvas(page).getByText('Wymaga uzupełnienia')).toHaveCount(5);
  await expectAccessible(page, 'editor with what is missing');
  await entry.getByRole('checkbox', { name: `Darmowy ${run}` }).click();
  await expect(node(page, `Dostaje: Darmowy ${run}`)).toBeVisible();
  await expect(canvas(page).getByText('Wymaga uzupełnienia')).toHaveCount(4);

  // Both tag steps go: this platform may have no mailing service.
  await node(page, 'Wpisz tag').first().click();
  await page.getByRole('button', { name: 'Usuń krok' }).click();
  await node(page, 'Wpisz tag').click();
  await page.getByRole('button', { name: 'Usuń krok' }).click();
  await node(page, 'Wybierz stronę').click();
  await panel(page, 'Wybierz stronę')
    .getByRole('combobox', { name: 'Strona, kurs lub produkt' })
    .selectOption({ label: `Oferta ${run}` });
  const days = panel(page, `Oferta ${run}`).getByRole('textbox', { name: 'Czekaj najwyżej (dni)' });
  await days.fill('91');
  await expect(days).toHaveAccessibleDescription(/Wpisz liczbę całkowitą od 1 do 90\.$/);
  await days.fill('5');
  await node(page, 'Wybierz warunek').click();
  const rule = panel(page, 'Wybierz warunek');
  await rule
    .getByRole('combobox', { name: 'Warunek' })
    .selectOption({ label: 'Ma kurs lub produkt' });
  await rule
    .getByRole('combobox', { name: 'Kurs lub produkt' })
    .selectOption({ label: `Płatny ${run}` });
  await expect(node(page, `Ma: Płatny ${run}?`)).toBeVisible();

  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(page.getByText(/^Opublikowano lejek/)).toBeVisible();
  const header = page.getByRole('banner');
  await expect(header.getByText('Aktywny', { exact: true })).toBeVisible();

  // A change after publishing waits in the draft; what was saved is there after a reload.
  await node(page, 'Czekaj 2 dni').click();
  await panel(page, 'Czekaj 2 dni').getByRole('textbox', { name: 'Czekaj' }).fill('3');
  await expect(header.getByText('Aktywny · zmiany w szkicu')).toBeVisible();
  await expect(saved(page)).toBeVisible();
  await page.reload();
  await expect(node(page, 'Czekaj 3 dni')).toBeVisible();
  const pause = page.getByRole('button', { name: 'Wstrzymaj' });
  await hydrated(pause);
  await pause.click();
  await expect(header.getByText('Wstrzymany', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Zamknij edytor' }).click();
  await expect(page).toHaveURL(/\/admin\/funnels$/);

  // The list: search, the row's menu.
  const search = page.getByRole('searchbox', { name: 'Szukaj lejka…' });
  await hydrated(search);
  await search.fill(`nie ma ${run}`);
  await expect(page.getByText(`Brak wyników dla „nie ma ${run}”`).first()).toBeVisible();
  await search.fill(run);
  await expect(row(page, name)).toContainText('Wstrzymany');
  await expectAccessible(page, 'funnel list');
  const actions = (funnel: string) => page.getByRole('button', { name: `Akcje: ${funnel}` });
  await actions(name).click();
  await page.getByRole('menuitem', { name: 'Wznów' }).click();
  await expect(row(page, name)).toContainText('Aktywny · zmiany w szkicu');
  await actions(name).click();
  await page.getByRole('menuitem', { name: 'Duplikuj' }).click();
  await expect(row(page, `Kopia: ${name}`)).toContainText('Szkic');
  await actions(`Kopia: ${name}`).click();
  await page.getByRole('menuitem', { name: 'Zmień nazwę' }).click();
  const rename = page.getByRole('dialog', { name: 'Zmień nazwę lejka' });
  await rename.getByRole('textbox', { name: 'Nazwa lejka' }).fill(`Drugi ${run}`);
  await rename.getByRole('button', { name: 'Zapisz' }).click();
  await expect(row(page, `Drugi ${run}`)).toBeVisible();

  // The panel search finds funnels too.
  await page.goto(`/admin/search?q=${run}`);
  await expect(
    page.getByRole('region', { name: 'Lejki' }).getByRole('link', { name: `Drugi ${run}` }),
  ).toHaveAttribute('href', /\/admin\/funnels\/[0-9a-f-]{36}\/edit$/);

  await page.goto(`/admin/funnels?q=${run}`);
  for (const funnel of [`Drugi ${run}`, name]) {
    await hydrated(actions(funnel));
    await actions(funnel).click();
    await page.getByRole('menuitem', { name: 'Usuń' }).click();
    await page
      .getByRole('dialog', { name: `Usunąć lejek ${funnel}?` })
      .getByRole('button', { name: 'Usuń lejek' })
      .click();
    await expect(row(page, funnel)).toHaveCount(0);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('steps are added, dragged, moved with the keyboard, undone and removed', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await signInAsAnna(page, baseURL);
  await newFunnel(page, `Kroki ${randomUUID().slice(0, 8)}`, /^Pusty lejek/);

  await addStep(page, /^Dodaj krok po kroku/, 'Czekaj');
  // The new step's settings open with the focus.
  await expect(panel(page, 'Czekaj 1 dzień').getByRole('heading')).toBeFocused();
  await addStep(page, 'Dodaj krok po kroku: 1. Czekaj 1 dzień', 'Dodaj tag');
  const tag = page.getByRole('textbox', { name: 'Tag' });
  await tag.fill('klient,vip');
  await expect(tag).toHaveAccessibleDescription(/Tag nie może zawierać przecinka\.$/);
  await tag.fill('lead');
  await addStep(page, 'Dodaj krok po kroku: 2. Tag: lead', 'Warunek Tak / Nie');
  await page
    .getByRole('combobox', { name: 'Warunek' })
    .selectOption({ label: 'Ma zgodę marketingową' });
  const consent = 'Ma zgodę marketingową?';
  await addStep(page, `Dodaj krok na gałęzi „Nie” kroku: 3. ${consent}`, 'Przejdź do');
  // Nothing follows a jump, so it cannot go between two steps.
  await page.getByRole('button', { name: 'Dodaj krok po kroku: 1. Czekaj 1 dzień' }).click();
  await expect(page.getByRole('menuitem', { name: 'Przejdź do' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await node(page, 'Wybierz krok docelowy').click();
  await page
    .getByRole('combobox', { name: 'Krok docelowy' })
    .selectOption({ label: '2. Tag: lead' });
  const all = ['Czekaj 1 dzień', 'Tag: lead', consent, 'Do: Tag: lead'];
  expect(await titles(page)).toEqual(all);

  // Dragged onto the "+" before the first step; dropped elsewhere it goes back.
  await page.getByRole('button', { name: 'Zamknij ustawienia kroku' }).click();
  await page.getByRole('button', { name: 'Dopasuj do ekranu' }).click();
  await expect(
    page.getByRole('button', { name: /^Dodaj krok po kroku: Wybierz/ }),
  ).toBeInViewport();
  const drag = async (name: string, to: { x: number; y: number }) => {
    const box = await node(page, name).first().boundingBox();
    if (!box) throw new Error(`No ${name} on the canvas`);
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 20, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  const first = await page
    .getByRole('button', { name: /^Dodaj krok po kroku: Wybierz/ })
    .boundingBox();
  if (!first) throw new Error('No first "+"');
  await drag('Tag: lead', { x: first.x + first.width / 2, y: first.y + first.height / 2 });
  const moved = ['Tag: lead', 'Czekaj 1 dzień', consent, 'Do: Tag: lead'];
  await expect.poll(() => titles(page)).toEqual(moved);
  await drag('Czekaj 1 dzień', { x: 100, y: 800 });
  await expect.poll(() => titles(page)).toEqual(moved);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => titles(page)).toEqual(all);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => titles(page)).toEqual(moved);

  // The same without dragging, with the keyboard only.
  await node(page, 'Czekaj 1 dzień').focus();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Czekaj 1 dzień').getByRole('heading')).toBeFocused();
  const moveIt = page.getByRole('button', { name: 'Przenieś', exact: true });
  await moveIt.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Wybierz „\+”/).first()).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Przenieś tutaj, po kroku: 2. Czekaj 1 dzień' }),
  ).toBeDisabled();
  await expectAccessible(page, 'choosing a new place');
  await page.keyboard.press('Escape');
  await expect(node(page, 'Czekaj 1 dzień')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page, 'Czekaj 1 dzień').getByRole('heading')).toBeFocused();
  await moveIt.focus();
  await page.keyboard.press('Enter');
  // The step takes the focus first; earlier, it would take it back from the chosen place.
  await expect(node(page, 'Czekaj 1 dzień')).toBeFocused();
  await page
    .getByRole('button', { name: `Przenieś tutaj, na gałęzi „Tak” kroku: 3. ${consent}` })
    .focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(() => titles(page))
    .toEqual(['Tag: lead', consent, 'Czekaj 1 dzień', 'Do: Tag: lead']);
  await expect(node(page, 'Czekaj 1 dzień')).toBeFocused();

  // Zooming.
  const zoom = page.getByRole('group', { name: 'Powiększenie' });
  const percent = async () => Number.parseInt((await zoom.textContent()) ?? '', 10);
  const before = await percent();
  await zoom.getByRole('button', { name: 'Powiększ' }).click();
  await expect.poll(percent).toBeGreaterThan(before);
  await zoom.getByRole('button', { name: 'Dopasuj do ekranu' }).click();

  // A condition with steps asks which branch stays.
  await node(page, consent).click();
  await page.getByRole('button', { name: 'Usuń krok' }).click();
  const remove = page.getByRole('dialog', { name: 'Usunąć krok z gałęziami?' });
  await expect(remove.getByRole('radio', { name: 'Zostaw gałąź „Tak” (1 krok)' })).toBeChecked();
  await expectAccessible(page, 'removing a condition');
  await remove.getByRole('button', { name: 'Usuń krok' }).click();
  expect(await titles(page)).toEqual(['Tag: lead', 'Czekaj 1 dzień']);
});

test('a funnel gives a trial and a coupon, and the student uses the code at the cart (ADR 0053)', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const run = randomUUID().slice(0, 8);
  const area = demoStudentArea(baseURL);
  const [first, tried, next] = [`Pierwszy ${run}`, `Próbny ${run}`, `Następny ${run}`];
  await signInAsAnna(page, baseURL);
  const firstId = await courseForSale(page, first, `pierwszy-${run}`);
  await courseForSale(page, tried, `probny-${run}`);
  await courseForSale(page, next, `nastepny-${run}`, '200');

  await newFunnel(page, `Kupon ${run}`, /^Pusty lejek/);
  await node(page, 'Wybierz początek').click();
  await page.getByRole('checkbox', { name: first }).click();
  await page.getByRole('checkbox', { name: 'Także osoby dodane ręcznie' }).click();

  await addStep(page, /^Dodaj krok po kroku: Dostaje/, 'Daj dostęp');
  const item = page.getByRole('combobox', { name: 'Kurs lub produkt' });
  await item.selectOption({ label: tried });
  await expect(page.getByRole('textbox', { name: 'Liczba dni' })).toHaveValue('7');
  await expect(node(page, `Dostęp: ${tried}`)).toContainText('na 7 dni');

  await addStep(page, /^Dodaj krok po kroku: 1\./, 'Daj kupon');
  await page.getByRole('combobox', { name: 'Na co działa' }).selectOption({
    label: 'Wybrany kurs lub produkt',
  });
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  const percent = page.getByRole('textbox', { name: 'Rabat (%)' });
  await expect(percent).toBeFocused();
  await expect(percent).toHaveAccessibleDescription('Podaj wysokość rabatu.');
  await expectAccessible(page, 'coupon step with what is missing');
  await percent.fill('25');
  await item.selectOption({ label: next });
  await expect(node(page, `−25% · ${next}`)).toContainText('ważny 3 dni');

  // A course itself, without a page of its own.
  await addStep(page, /^Dodaj krok po kroku: 2\./, 'Strona, kurs lub produkt');
  await page
    .getByRole('combobox', { name: 'Strona, kurs lub produkt' })
    .selectOption({ label: next });
  await expect(node(page, next).last()).toContainText('czeka na zakup do 7 dni');

  await addStep(page, /^Dodaj krok po kroku: 3\./, 'Czekaj aż…');
  const awaited = page.getByRole('combobox', { name: 'Na co czekać' });
  await awaited.selectOption({ label: 'Postęp w kursie' });
  await page.getByRole('combobox', { name: 'Kurs', exact: true }).selectOption({ label: next });
  await expect(node(page, `Aż ukończy kurs: ${next}`)).toBeVisible();
  await page.getByRole('textbox', { name: 'Co najmniej (%)' }).fill('50');
  await expect(node(page, `Aż przejdzie 50% kursu: ${next}`)).toBeVisible();
  await awaited.selectOption({ label: 'Ukończona lekcja' });
  await page.getByRole('combobox', { name: 'Kurs', exact: true }).selectOption({ label: next });
  await page.getByRole('combobox', { name: 'Lekcja' }).selectOption({ index: 1 });
  await expect(node(page, /Aż ukończy lekcję: /)).toContainText('najwyżej 7 dni');
  await expectAccessible(page, 'waiting for a lesson');
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(page.getByText(/^Opublikowano lejek/)).toBeVisible();

  // The student added to the first course goes in: the worker gives the trial and the code.
  const student = newStudent(run, 'kupon');
  await addStudent(page, firstId, student.email);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  const coupons = learner.getByRole('region', { name: 'Twoje kupony' });
  await expect(async () => {
    await learner.reload();
    await expect(coupons).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await expect(coupons.getByRole('heading', { name: `−25% · ${next}` })).toBeVisible();
  // A trial says when it ends; a course for good says nothing.
  const card = (title: string) => learner.getByRole('article').filter({ hasText: title });
  await expect(card(tried)).toContainText(`Dostęp do ${dayFromToday(7)}`);
  await expect(card(first)).not.toContainText('Dostęp do');
  await expectAccessible(learner, 'student home with a coupon');
  const use = coupons.getByRole('link', { name: /^Użyj kodu / });
  const code = ((await use.getAttribute('aria-label')) ?? '').replace('Użyj kodu ', '');
  expect(code).toMatch(/^[A-Z2-9]{10}$/);

  // The code in a link waits for the first item, and then works.
  await learner.goto(`${area}/checkout?coupon=${code}`);
  await expect(learner.getByText(`Kod ${code} czeka`)).toBeVisible();
  await learner.goto(`${area}/checkout?add=course:nastepny-${run}`);
  await expect(learner.getByText(`Kod ${code} dodany`)).toBeVisible();
  await expect(learner).toHaveURL(`${area}/checkout`);
  // "Użyj" brings both at once.
  await learner.evaluate(() => window.localStorage.clear());
  await learner.goto(`${area}/learn`);
  await use.click();
  await expect(learner.getByText(`Kod ${code} dodany`)).toBeVisible();
  await expect(learner.getByRole('region', { name: 'Podsumowanie' })).toContainText(/150,00\szł/);
  await learner.context().close();

  // The creator finds it in a tab of its own, not among their own coupons.
  await page.goto(`/admin/coupons?q=${code}`);
  await expect(page.getByText(`Brak wyników dla „${code}”`).first()).toBeVisible();
  const tab = page.getByRole('button', { name: 'Z lejków' });
  await hydrated(tab);
  await tab.click();
  await expect(page.getByRole('listitem').filter({ hasText: code })).toContainText('0 / 1');
  await expectAccessible(page, 'coupons given by funnels');
});

test('a funnel tells the student, moves them on, and the email takes them off with its link (ADR 0054)', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(240_000);
  const run = randomUUID().slice(0, 8);
  const area = demoStudentArea(baseURL);
  const [known, opened] = [`Znany ${run}`, `Nowy ${run}`];
  await signInAsAnna(page, baseURL);
  const knownId = await courseForSale(page, known, `znany-${run}`);
  const openedId = await courseForSale(page, opened, `nowy-${run}`);

  // The funnel others lead to.
  await newFunnel(page, `Drugi ${run}`, /^Pusty lejek/);
  await node(page, 'Wybierz początek').click();
  await page
    .getByRole('combobox', { name: 'Kto wchodzi' })
    .selectOption({ label: 'Tylko przeniesieni z innego lejka' });
  await addStep(page, /^Dodaj krok po kroku: Tylko/, 'Powiadom klienta');
  await page.getByRole('textbox', { name: 'Tytuł' }).fill('Drugi lejek');
  await page.getByRole('textbox', { name: 'Treść' }).fill('Jesteś w drugim lejku.');
  await page
    .getByRole('combobox', { name: 'Gdzie pokazać' })
    .selectOption({ label: 'tylko w panelu' });
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(page.getByText(/^Opublikowano lejek/)).toBeVisible();

  // The first one: two items open it; a date, a message, an alert, and the way to the other.
  await newFunnel(page, `Pierwszy ${run}`, /^Pusty lejek/);
  await node(page, 'Wybierz początek').click();
  await page.getByRole('checkbox', { name: opened }).click();
  await page.getByRole('checkbox', { name: known }).click();
  await expect(node(page, `Dostaje: ${opened} albo 1 inny`)).toBeVisible();
  await page.getByRole('checkbox', { name: known }).click();
  await page.getByRole('checkbox', { name: 'Także osoby dodane ręcznie' }).click();

  await addStep(page, /^Dodaj krok po kroku: Dostaje/, 'Czekaj do daty');
  await expect(node(page, 'Do: poniedziałek, 09:00')).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Na co czekać' })
    .selectOption({ label: 'Do konkretnej daty' });
  await addStep(page, /^Dodaj krok po kroku: 1\./, 'Powiadom klienta');
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  const date = page.getByLabel('Data');
  await expect(date).toBeFocused();
  await expect(date).toHaveAccessibleDescription('Podaj datę.');
  await expectAccessible(page, 'date step with what is missing');
  // A date that passed keeps nobody.
  await date.fill('2026-01-01');
  await expect(node(page, 'Do: 1 stycznia 2026, 09:00')).toBeVisible();

  await node(page, 'Napisz wiadomość').click();
  await page.getByRole('textbox', { name: 'Tytuł' }).fill(`Zacznij, {imię} ${run}`);
  await page.getByRole('textbox', { name: 'Treść' }).fill('Pierwsza lekcja ma 5 minut.');
  await page
    .getByRole('combobox', { name: 'Przycisk prowadzi do' })
    .selectOption({ label: opened });
  await expect(page.getByRole('textbox', { name: 'Napis na przycisku' })).toHaveValue('Zobacz');
  await expectAccessible(page, 'message step');
  await addStep(page, /^Dodaj krok po kroku: 2\./, 'Powiadom mnie');
  await page.getByRole('textbox', { name: 'Co mam Ci napisać' }).fill('Ktoś zaczął kurs.');
  await addStep(page, /^Dodaj krok po kroku: 3\./, 'Przenieś do innego lejka');
  await page.getByRole('combobox', { name: 'Lejek' }).selectOption({ label: `Drugi ${run}` });
  await expect(node(page, `Do lejka: Drugi ${run}`)).toBeVisible();
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(page.getByText(/^Opublikowano lejek/)).toBeVisible();

  // A student who agreed to marketing gets the course: the message in the student area and by email.
  const student = newStudent(run, 'wiadomosc');
  await addStudent(page, knownId, student.email);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/account`);
  const agreed = learner.getByRole('checkbox', { name: /Chcę|nowości|ofert/i });
  await hydrated(agreed);
  await agreed.click();
  await expect(agreed).toBeChecked();
  await expect(learner.getByRole('status').filter({ hasText: /Zapisano/ })).toBeVisible();
  await addStudent(page, openedId, student.email);

  const mail = await emailWithSubject(request, student.email, new RegExp(`^Zacznij, .+ ${run}$`));
  expect(mail.text).toContain(`Zobacz: ${area}/learn/courses/nowy-${run}`);
  const notices = learner.getByRole('region', { name: 'Wiadomości' });
  await learner.goto(`${area}/learn`);
  await expect(notices.getByRole('heading', { level: 3 })).toHaveText([
    'Drugi lejek',
    mail.subject,
  ]);
  await expect(notices.getByRole('link', { name: 'Zobacz' })).toHaveAttribute(
    'href',
    `/learn/courses/nowy-${run}`,
  );
  await expectAccessible(learner, 'student home with messages');
  const close = notices.getByRole('button', { name: 'Zamknij wiadomość: Drugi lejek' });
  await hydrated(close);
  await close.click();
  await expect(notices.getByRole('heading', { level: 3 })).toHaveText([mail.subject]);
  // The focus goes on to the message that is left.
  await expect(notices.getByRole('button', { name: /^Zamknij wiadomość: Zacznij/ })).toBeFocused();
  await expect(async () => {
    await learner.reload();
    await expect(notices.getByRole('heading', { level: 3 })).toHaveText([mail.subject], {
      timeout: 2_000,
    });
  }).toPass();

  // The email's link takes them off without signing in and without another click.
  const link = /\S+\/learn\/unsubscribe\?notice=\S+/.exec(mail.text)?.[0] ?? '';
  const stranger = await newBrowser(browser, baseURL);
  await stranger.goto(link);
  await expect(stranger.getByText('Nie wyślemy Ci już nowości ani ofert.')).toBeVisible();
  await expectAccessible(stranger, 'unsubscribed');
  await stranger.goto(`${area}/learn/unsubscribe?notice=${randomUUID()}`);
  await expect(stranger.getByText(/^Ten link nie działa/)).toBeVisible();
  await stranger.context().close();
  // With the last message gone, the focus is on the page's title; going back does not bring the message back.
  const last = notices.getByRole('button', { name: /^Zamknij wiadomość: Zacznij/ });
  await hydrated(last);
  await last.press('Enter');
  await expect(notices).toHaveCount(0);
  await expect(learner.getByRole('heading', { level: 1 })).toBeFocused();
  await learner.goto(`${area}/learn/account`);
  await expect(agreed).not.toBeChecked();
  await learner.goBack();
  await expect(learner.getByRole('heading', { level: 1 })).toHaveText(/^Dzień dobry/);
  await expect(notices).toHaveCount(0);
  await learner.goto(`${area}/learn/account`);

  // A mail client's own button posts to the address in the header; opening that address shows the page.
  await hydrated(agreed);
  await agreed.click();
  await expect(agreed).toBeChecked();
  await expect(learner.getByRole('status').filter({ hasText: /Zapisano/ })).toBeVisible();
  const api = link.replace('/learn/unsubscribe', '/learn/api/unsubscribe');
  const posted = await request.post(api, { form: { 'List-Unsubscribe': 'One-Click' } });
  expect(posted.status()).toBe(200);
  await learner.reload();
  await expect(agreed).not.toBeChecked();
  const got = await request.get(api, { maxRedirects: 0 });
  expect(got.headers()['location']).toBe(new URL(link).pathname + new URL(link).search);
  await learner.context().close();
});

test('a funnel saved in another tab is not overwritten', async ({ page, context, baseURL }) => {
  await signInAsAnna(page, baseURL);
  await newFunnel(page, `Karty ${randomUUID().slice(0, 8)}`, /^Pusty lejek/);
  const other = await context.newPage();
  await other.goto(page.url());
  await hydrated(other.getByRole('button', { name: 'Opublikuj' }));
  await addStep(page, /^Dodaj krok po kroku/, 'Czekaj');
  await page.getByRole('button', { name: 'Zapisz', exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await addStep(other, /^Dodaj krok po kroku/, 'Strona, kurs lub produkt');
  const conflict = other.getByRole('dialog', { name: 'Lejek zmienił się w innym miejscu' });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: 'Wczytaj ponownie' }).last().click();
  await expect(node(other, 'Czekaj 1 dzień')).toBeVisible();
  expect(await titles(other)).toEqual(['Czekaj 1 dzień']);
});

test('on a phone the settings open under the canvas', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAnna(page, baseURL);
  await newFunnel(page, `Telefon ${randomUUID().slice(0, 8)}`, /^Darmowy materiał/);
  await node(page, 'Czekaj 2 dni').click();
  const settings = panel(page, 'Czekaj 2 dni');
  await expect(settings.getByRole('textbox', { name: 'Czekaj' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Opublikuj' })).toBeInViewport();
  await expectAccessible(page, 'editor on a phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
