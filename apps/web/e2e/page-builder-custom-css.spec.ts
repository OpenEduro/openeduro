import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// PLAN 1.10 (B4), ADR 0020 and 0026: reusable classes, a block's own CSS per device and the page's CSS. Custom CSS
// is parsed and written again from its syntax tree; what is refused is listed under its field and never reaches the
// page.

const preview = (page: Page) => page.frameLocator('#preview-frame');
const block = (page: Page, id: string) => preview(page).locator(`[data-puck-component="${id}"]`);
const element = (page: Page, id: string) => preview(page).locator(`[data-oe-id="${id}"]`);
const announcer = (page: Page) => page.locator('[data-oe-announcer]');
const stylesheet = (page: Page) => preview(page).locator('style[data-oe-page-styles]');
const advanced = (page: Page) => page.getByRole('tabpanel', { name: 'Zaawansowane' });

async function selectBlock(page: Page, id: string, heading: string) {
  await block(page, id).click();
  await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
}

async function openAdvanced(page: Page) {
  await page.getByRole('tab', { name: 'Zaawansowane' }).click();
}

/** The page's own settings: nothing selected (a click beside the preview, on Puck's canvas, clears the selection). */
async function openPageSettings(page: Page) {
  const settings = page.getByRole('heading', { name: 'Klasy strony' });
  if (!(await settings.isVisible())) {
    await page
      .locator('[class*="_PuckCanvas_"]')
      .first()
      .click({ position: { x: 8, y: 300 } });
  }
  await expect(settings).toBeVisible();
}

test.describe('classes and custom CSS', () => {
  test.use({ locale: 'pl-PL' });

  test('creates a class, gives it to two blocks, styles it, renames it and deletes it', async ({
    page,
  }) => {
    await page.goto('/dev/builder');
    await selectBlock(page, 'Heading-hero', 'Nagłówek');
    await openAdvanced(page);
    await advanced(page).getByLabel('Nazwa nowej klasy').fill('Akcent');
    await advanced(page).getByRole('button', { name: 'Utwórz i dodaj' }).click();
    await expect(announcer(page)).toHaveText('Utworzono klasę Akcent.');
    await expect(element(page, 'Heading-hero')).toHaveClass(/oe-class-[a-z0-9]+/);

    await selectBlock(page, 'Text-hero', 'Tekst');
    await advanced(page).getByLabel('Klasa strony').selectOption({ label: 'Akcent' });
    await advanced(page).getByRole('button', { name: 'Dodaj klasę' }).click();
    await expect(announcer(page)).toHaveText('Dodano klasę Akcent.');

    // The class's look, edited from a block that has it: both blocks follow.
    await page.getByRole('tab', { name: 'Styl' }).click();
    await page
      .getByRole('tabpanel', { name: 'Styl' })
      .getByLabel('Styl dla')
      .selectOption({ label: 'Akcent' });
    const panel = page.getByRole('tabpanel', { name: 'Styl' });
    await expect(panel.getByText('Zmieniasz klasę Akcent: mają ją 2 elementy.')).toBeVisible();
    await panel.getByRole('button', { name: /^Tło/ }).click();
    await panel.getByLabel('Kolor tła: Wybierz kolor').fill('#fde68a');
    for (const id of ['Heading-hero', 'Text-hero']) {
      await expect(element(page, id)).toHaveCSS('background-color', 'rgb(253, 230, 138)');
    }
    await expect
      .poll(() => stylesheet(page).textContent())
      .toMatch(/\.oe-class-[a-z0-9]+\{background-color:#fde68a\}/);

    await openPageSettings(page);
    const rename = page.getByRole('textbox', { name: 'Nazwa klasy: Akcent' });
    await expect(page.getByRole('region', { name: 'Klasy strony' })).toContainText('2 elementy');
    await rename.fill('Wyróżnienie');
    await rename.press('Enter');
    await expect(announcer(page)).toHaveText('Zmieniono nazwę klasy na Wyróżnienie.');

    await page.getByRole('button', { name: 'Usuń klasę Wyróżnienie' }).click();
    const dialog = page.getByRole('dialog', { name: 'Usunąć klasę Wyróżnienie?' });
    await expect(dialog).toContainText('Używają jej 2 elementy; stracą jej styl.');
    await dialog.getByRole('button', { name: 'Usuń klasę' }).click();
    await expect(announcer(page)).toHaveText('Usunięto klasę Wyróżnienie.');
    await expect(element(page, 'Heading-hero')).not.toHaveClass(/oe-class-/);
    await expect(element(page, 'Heading-hero')).not.toHaveCSS(
      'background-color',
      'rgb(253, 230, 138)',
    );
  });

  test('sets a block’s own CSS per device and lists what it refuses', async ({ page }) => {
    await page.goto('/dev/builder');
    await selectBlock(page, 'Heading-hero', 'Nagłówek');
    await openAdvanced(page);
    const css = advanced(page).getByLabel('Własny CSS');
    const headline = element(page, 'Heading-hero');

    await css.fill('color: rgb(200, 30, 60);');
    await css.press('Tab');
    await expect(headline).toHaveCSS('color', 'rgb(200, 30, 60)');

    // The phone gets its own CSS; the desktop's still applies elsewhere.
    await page.getByRole('button', { name: 'Przełącz na widok Telefon' }).click();
    await expect(css).toHaveValue('');
    await css.fill('color: rgb(0, 128, 0)');
    await css.press('Tab');
    await expect
      .poll(() => stylesheet(page).textContent())
      .toContain('@media (max-width:767.98px){[data-oe-id="Heading-hero"]{color:rgb(0,128,0)}}');

    // What the sanitizer refuses is said with its line, and kept from the page.
    await css.fill('& { color: rgb(0, 128, 0) }\n& { behavior: url(x.htc) }\n@import url(x.css);');
    await css.press('Tab');
    await expect(css).toHaveAccessibleDescription(
      /Linia 2: właściwość „behavior” jest nieznana lub niedozwolona\./,
    );
    await expect(css).toHaveAccessibleDescription(/Linia 3: reguła @import jest niedozwolona\./);
    const sheet = (await stylesheet(page).textContent()) ?? '';
    for (const forbidden of ['behavior', 'url(', '@import']) expect(sheet).not.toContain(forbidden);

    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
  });

  test('sets the page’s CSS, with body as the page, weaker than the blocks’ own styles', async ({
    page,
  }) => {
    await page.goto('/dev/builder');
    await openPageSettings(page);
    const css = page.getByRole('textbox', { name: 'CSS strony' });
    await css.fill(
      'body { color: rgb(10, 20, 30) }\nh2 { letter-spacing: 3px }\nh1 { font-size: 10px }',
    );
    await css.press('Tab');

    await expect(preview(page).locator('main.oe-page')).toHaveCSS('color', 'rgb(10, 20, 30)');
    await expect(preview(page).getByRole('heading', { name: 'Co dostajesz' })).toHaveCSS(
      'letter-spacing',
      '3px',
    );
    // The headline's own font size wins over the page's CSS.
    await expect(element(page, 'Heading-hero')).toHaveCSS('font-size', '44px');

    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
  });
});
