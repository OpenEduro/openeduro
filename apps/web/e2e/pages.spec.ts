import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  chooseFiles,
  demoStudentArea,
  expectAccessible,
  hydrated,
  pngImage,
  signInAsAnna,
} from './support';

// PLAN 4, the pages module on the demo platform (mockups PagesList and Builder, ADR 0027): pages created from a
// template in a dialog, the builder's autosave, publishing, versions, a conflict between two tabs, the preview of the
// draft, images uploaded for a page and served to visitors. The e2e database is reused between runs, so every page
// gets this run's own names and addresses.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);
const BUILDER_URL = /\/admin\/pages\/([0-9a-f-]{36})\/edit$/;

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const preview = (page: Page) => page.frameLocator('#preview-frame');
const announcer = (page: Page) => page.locator('[data-oe-announcer]');
const snackbar = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const saveState = (page: Page) => page.getByText(/^(Zapisano|Zapisywanie…)/);

/** Creates a page through the "Nowa strona" dialog; the browser ends in its builder. Returns its id. */
async function newPage(page: Page, name: string, path: string, template: string): Promise<string> {
  await page.goto('/admin/pages');
  const create = page.getByRole('button', { name: '+ Nowa strona' });
  await hydrated(create);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
  await dialog.getByRole('textbox', { name: 'Nazwa strony' }).fill(name);
  await dialog.getByRole('textbox', { name: 'Adres' }).fill(path);
  await dialog.getByRole('radio', { name: new RegExp(`^${template}`) }).click();
  await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
  await expect(page).toHaveURL(BUILDER_URL);
  return BUILDER_URL.exec(page.url())?.[1] ?? '';
}

/** Types over the page's h1 in the preview, as a creator edits text in place, and waits for the autosave. */
async function retitle(page: Page, text: string): Promise<void> {
  await edit(page, text);
  await expect(saveState(page)).toHaveText('Zapisywanie…');
  await expect(saveState(page)).toHaveText(/^Zapisano/);
}

/**
 * Selects a block in the preview as a person clicks it (Puck's wrapper takes the click) and waits for its fields; a
 * click before the editor is ready is tried again.
 */
async function select(page: Page, id: string, label: string): Promise<void> {
  await expect(async () => {
    await preview(page).locator(`[data-puck-component="${id}"]`).click();
    await expect(page.getByRole('heading', { level: 2, name: label })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
}

/** Selects the h1's block and changes its text in the panel (editing in place is covered by the builder's spec). */
async function edit(page: Page, text: string): Promise<void> {
  await select(page, 'Heading-hero', 'Nagłówek');
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill(text);
  await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText(text);
}

test.describe('pages list (mockup PagesList)', () => {
  test('creates a page in a dialog, changes its settings and deletes it, with the errors of each field', async ({
    page,
  }) => {
    await page.goto('/admin/pages');
    const create = page.getByRole('button', { name: '+ Nowa strona' });
    await hydrated(create);
    await create.click();
    const dialog = page.getByRole('dialog', { name: 'Nowa strona' });
    await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
    const name = dialog.getByRole('textbox', { name: 'Nazwa strony' });
    const path = dialog.getByRole('textbox', { name: 'Adres' });
    await expect(name).toBeFocused();
    await expect(name).toHaveAccessibleDescription(/To pole jest wymagane\./);
    // The address follows the name until the creator types their own.
    await name.fill(`Pewność ${run}`);
    await expect(path).toHaveValue(`/pewnosc-${run}`);
    await name.fill(`O mnie ${run}`);
    await expect(path).toHaveValue(`/o-mnie-${run}`);
    await path.fill('admin/strona');
    await expect(path).toHaveAccessibleDescription(
      /Tego adresu używa sama platforma\. Wybierz inny\./,
    );
    await name.fill(`O mnie ${run} `);
    await expect(path).toHaveValue('admin/strona');
    await name.fill(`O mnie ${run}`);
    await expectAccessible(page, 'New page dialog');
    await path.fill(`o-mnie-${run}`);
    await dialog.getByRole('radio', { name: /^O mnie/ }).click();
    await dialog.getByRole('button', { name: 'Utwórz stronę' }).click();
    await expect(page).toHaveURL(BUILDER_URL);
    await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('O mnie');

    await newPage(page, `Zajęta ${run}`, `zajeta-${run}`, 'Pusta strona');
    await page.goto(`/admin/pages?q=${run}`);
    const row = page.getByRole('listitem').filter({ hasText: `O mnie ${run}` });
    await expect(row).toContainText(`/o-mnie-${run}`);
    await expect(row).toContainText('Szkic');
    await expectAccessible(page, 'PagesList');

    await row.getByRole('button', { name: `Ustawienia strony O mnie ${run}` }).click();
    const settings = page.getByRole('dialog', { name: `Ustawienia strony O mnie ${run}` });
    const settingsName = settings.getByRole('textbox', { name: 'Nazwa strony' });
    const settingsPath = settings.getByRole('textbox', { name: 'Adres' });
    // An existing page keeps its address when its name changes: its links keep working.
    await settingsName.fill(`Kim jestem ${run}`);
    await expect(settingsPath).toHaveValue(`/o-mnie-${run}`);
    await settingsName.fill(`O mnie ${run}`);
    await settingsPath.fill(`zajeta-${run}`);
    await settings.getByRole('button', { name: 'Zapisz' }).click();
    await expect(settingsPath).toHaveAccessibleDescription(/Ten adres ma już inna strona\./);
    await expect(settingsPath).toBeFocused();
    await settingsPath.fill(`kim-jestem-${run}`);
    await settings.getByRole('button', { name: 'Zapisz' }).click();
    await expect(snackbar(page, 'Zapisano ustawienia strony.')).toBeVisible();
    await expect(row).toContainText(`/kim-jestem-${run}`);

    await row.getByRole('button', { name: `Usuń stronę O mnie ${run}` }).click();
    const confirm = page.getByRole('dialog', { name: `Usunąć stronę O mnie ${run}?` });
    await expect(confirm).toContainText('Strona i jej wersje znikną na zawsze.');
    await confirm.getByRole('button', { name: 'Usuń stronę' }).click();
    await expect(snackbar(page, `Usunięto stronę O mnie ${run}.`)).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Strony' })).toBeFocused();
  });

  test('finds pages by address and says when nothing matches', async ({ page }) => {
    await newPage(page, `Webinar ${run}`, `webinar-${run}`, 'Pusta strona');
    await page.goto('/admin/pages');
    const search = page.getByRole('searchbox', { name: 'Szukaj strony…' });
    await hydrated(search);
    await search.fill(`/webinar-${run}`);
    await expect(page.getByRole('listitem').filter({ hasText: `Webinar ${run}` })).toBeVisible();
    await search.fill(`brak-${run}`);
    await expect(page.getByText(`Brak wyników dla „brak-${run}”`).first()).toBeVisible();
    await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
    await expect(search).toHaveValue('');

    // The panel's own search finds pages too, and opens them in the builder.
    const topbar = page.getByRole('search').getByRole('searchbox', { name: 'Szukaj', exact: true });
    await topbar.fill(`webinar ${run}`);
    await page.keyboard.press('Enter');
    const results = page.getByRole('region', { name: 'Strony' });
    await expect(results.getByRole('link', { name: `Webinar ${run}` })).toHaveAttribute(
      'href',
      /\/admin\/pages\/[0-9a-f-]{36}\/edit$/,
    );
  });
});

test.describe('the builder (mockup Builder)', () => {
  // The editor loads Puck and the page in an iframe, and the autosave waits for a pause in typing.
  test.setTimeout(90_000);

  test('saves the draft as it changes, publishes it, restores a version and unpublishes', async ({
    page,
  }) => {
    await newPage(page, `Sprzedaż ${run}`, `sprzedaz-${run}`, 'Strona sprzedażowa');
    await expect(page.getByText(`/sprzedaz-${run}`)).toBeVisible();
    await retitle(page, 'Pierwsza wersja');
    await page.reload();
    await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Pierwsza wersja');

    await page.getByRole('button', { name: 'Opublikuj' }).click();
    await expect(announcer(page)).toHaveText('Opublikowano stronę.');
    await expect(page.getByRole('button', { name: 'Opublikowana' })).toBeDisabled();

    await retitle(page, 'Druga wersja');
    await expect(page.getByRole('button', { name: 'Opublikuj zmiany' })).toBeEnabled();

    await page.getByRole('button', { name: 'Historia wersji' }).click();
    const versions = page.getByRole('dialog', { name: 'Historia wersji' });
    await expect(versions.getByRole('listitem')).toHaveCount(1);
    await expect(versions.getByRole('listitem')).toContainText('Wersja 1');
    await expect(versions.getByRole('listitem')).toContainText('na żywo');
    await versions.getByRole('button', { name: 'Przywróć wersję 1 do szkicu' }).click();
    await expect(preview(page).getByRole('heading', { level: 1 })).toHaveText('Pierwsza wersja');

    await page.getByRole('button', { name: 'Wycofaj publikację' }).click();
    await expect(announcer(page)).toHaveText('Wycofano publikację strony.');
    await expect(page.getByRole('button', { name: 'Opublikuj', exact: true })).toBeEnabled();

    await page.getByRole('button', { name: 'Zamknij edytor' }).click();
    await expect(page).toHaveURL(/\/admin\/pages$/);
  });

  test('stops saving when the page changed in another tab, and loads it again', async ({
    page,
  }) => {
    await newPage(page, `Dwie karty ${run}`, `dwie-karty-${run}`, 'Strona sprzedażowa');
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(preview(other).getByRole('heading', { level: 1 })).toBeVisible();

    await retitle(page, 'Z pierwszej karty');
    await edit(other, 'Z drugiej karty');

    const conflict = other.getByRole('dialog', { name: 'Strona zmieniła się w innym miejscu' });
    await expect(conflict).toBeVisible();
    await conflict.getByRole('button', { name: 'Wczytaj ponownie' }).first().click();
    await expect(preview(other).getByRole('heading', { level: 1 })).toHaveText('Z pierwszej karty');
  });

  test('uploads an image for the page, previews the draft as visitors will see it, and serves the image', async ({
    page,
  }) => {
    await newPage(page, `Obrazy ${run}`, `obrazy-${run}`, 'Strona sprzedażowa');
    await select(page, 'Heading-hero', 'Nagłówek');
    await page.getByTestId('drawer-item:Image').getByTitle('Wstaw: Obraz').click();
    await expect(announcer(page)).toHaveText('Wstawiono Obraz za: Nagłówek.');

    // A format pages cannot show is refused before it is sent.
    await chooseFiles(page, page.getByRole('button', { name: 'Wybierz: Obraz' }), {
      name: 'animacja.gif',
      mimeType: 'image/gif',
      buffer: Buffer.from('GIF89a'),
    });
    await expect(
      page.getByRole('alert').filter({ hasText: 'Nieobsługiwany format pliku.' }),
    ).toBeVisible();

    await chooseFiles(page, page.getByRole('button', { name: 'Wybierz: Obraz' }), {
      name: 'autorka.png',
      mimeType: 'image/png',
      buffer: pngImage(640, 360),
    });
    await expect(announcer(page)).toHaveText('Wgrano obraz.');
    await expect(page.getByText('640 × 360 px').filter({ visible: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Tekst alternatywny' }).fill('Autorka kursu');
    await expect(saveState(page)).toHaveText(/^Zapisano/);

    const opened = page.waitForEvent('popup');
    await page.getByRole('banner').getByRole('button', { name: 'Podgląd', exact: true }).click();
    const view = await opened;
    await view.waitForURL(/\/preview$/);
    await expect(view.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(view.locator('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow',
    );
    const image = view.getByRole('img', { name: 'Autorka kursu' });
    await expect(image).toHaveAttribute('width', '640');
    await expect(image).toHaveAttribute('height', '360');
    const src = (await image.getAttribute('src')) ?? '';
    expect(src).toMatch(/^\/media\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    await expectAccessible(view, 'Preview');

    // Served to anyone, never as a document.
    const served = await view.context().request.get(src);
    expect(served.status()).toBe(200);
    expect(served.headers()).toMatchObject({
      'content-type': 'image/png',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'public, max-age=31536000, immutable',
    });
    const [, tenant] = src.split('/').slice(1);
    expect((await view.request.get(`/media/${tenant}/${randomUUID()}`)).status()).toBe(404);
    expect((await view.request.get('/media/nie/obraz')).status()).toBe(404);
  });
});

/** The scripts a page loads, to check that none of the editor reaches visitors. */
async function scriptsOf(page: Page, url: string): Promise<string[]> {
  const bodies: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') bodies.push(response.text());
  });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return Promise.all(bodies);
}

test.describe('public pages on the platform’s address', () => {
  test.setTimeout(90_000);

  test('serve the published version with its search engine data, sitemap and robots rules, and nothing once unpublished', async ({
    page,
    baseURL,
    browser,
  }) => {
    const area = demoStudentArea(baseURL);
    const path = `/publiczna-${run}`;
    await newPage(page, `Publiczna ${run}`, path.slice(1), 'Strona sprzedażowa');
    // The page's own settings: nothing selected (a click beside the preview, on Puck's canvas).
    await page
      .locator('[class*="_PuckCanvas_"]')
      .first()
      .click({ position: { x: 8, y: 300 } });
    await page.getByRole('textbox', { name: 'Tytuł strony (SEO)' }).fill(`Mów pewnie ${run}`);
    await page
      .getByRole('textbox', { name: 'Opis strony (SEO)' })
      .fill('Kurs o mówieniu o sukcesach.');
    await expect(saveState(page)).toHaveText(/^Zapisano/);
    await page.getByRole('button', { name: 'Opublikuj' }).click();
    await expect(announcer(page)).toHaveText('Opublikowano stronę.');

    // A visitor: another browser, signed in nowhere.
    const visitorContext = await browser.newContext({ locale: 'pl-PL' });
    const visitor = await visitorContext.newPage();
    await visitor.goto(`${area}${path}`);
    await expect(visitor).toHaveTitle(`Mów pewnie ${run}`);
    await expect(visitor.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(visitor.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Kurs o mówieniu o sukcesach.',
    );
    await expect(visitor.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${area}${path}`,
    );
    await expect(visitor.locator('meta[property="og:url"]')).toHaveAttribute(
      'content',
      `${area}${path}`,
    );
    await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Tytuł Twojego kursu');
    const data = JSON.parse(
      (await visitor.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
    ) as { '@graph': { '@type': string; mainEntity?: { name: string }[] }[] };
    const faq = data['@graph'].find((node) => node['@type'] === 'FAQPage');
    expect(faq?.mainEntity?.[0]?.name).toBe('Jak długo mam dostęp do kursu?');
    await expectAccessible(visitor, 'Public page');
    const scripts = await scriptsOf(visitor, `${area}${path}`);
    expect(scripts.filter((source) => source.includes('viewport-zoom-auto'))).toEqual([]);

    const sitemap = await visitor.request.get(`${area}/sitemap.xml`);
    expect(sitemap.headers()['content-type']).toContain('application/xml');
    expect(await sitemap.text()).toContain(`<loc>${area}${path}</loc>`);
    const robots = await (await visitor.request.get(`${area}/robots.txt`)).text();
    expect(robots).toContain(`Sitemap: ${area}/sitemap.xml`);
    // The internal segment is never served as it is.
    expect((await visitor.request.get(`${area}/_site${path}`)).status()).toBe(404);

    await page.getByRole('button', { name: 'Wycofaj publikację' }).click();
    await expect(announcer(page)).toHaveText('Wycofano publikację strony.');
    const gone = await visitor.goto(`${area}${path}`);
    expect(gone?.status()).toBe(404);
    await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(
      'Nie znaleźliśmy tej strony',
    );
    expect(await (await visitor.request.get(`${area}/sitemap.xml`)).text()).not.toContain(path);
    await visitorContext.close();
  });
});
