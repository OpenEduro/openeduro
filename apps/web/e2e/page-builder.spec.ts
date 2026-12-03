import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './support';

// PLAN 1.9, ADR 0019: the Puck prototype. Per-device controls (mockup `Builder`): desktop is the base, the tablet
// and the phone inherit it until overridden. The stored JSON is rendered on the server, without JavaScript.

const HEADLINE = 'Mów o swoich sukcesach pewnie';

const DESKTOP = {
  fontSize: '44px',
  align: 'left',
  paddingTop: '40px',
  paddingRight: '40px',
  columns: 3,
};
const TABLET = {
  fontSize: '38px',
  align: 'left',
  paddingTop: '32px',
  paddingRight: '32px',
  columns: 2,
};
const PHONE = {
  fontSize: '30px',
  align: 'center',
  paddingTop: '24px',
  paddingRight: '20px',
  columns: 1,
};
// The breakpoints of docs/design-system.json on both sides: tablet below 1024 px, phone below 768 px.
const WIDTHS = [
  { width: 1280, ...DESKTOP },
  { width: 1024, ...DESKTOP },
  { width: 1023, ...TABLET },
  { width: 800, ...TABLET },
  { width: 768, ...TABLET },
  { width: 767, ...PHONE },
  { width: 390, ...PHONE },
] as const;

test.describe('the rendered page, without JavaScript', () => {
  test.use({ javaScriptEnabled: false, locale: 'pl-PL' });

  for (const device of WIDTHS) {
    test(`applies the values for ${device.width} px`, async ({ page }) => {
      await page.setViewportSize({ width: device.width, height: 900 });
      await page.goto('/dev/builder/render');

      const headline = page.getByRole('heading', { level: 1, name: HEADLINE });
      await expect(headline).toHaveCSS('font-size', device.fontSize);
      await expect(headline).toHaveCSS('text-align', device.align);
      const hero = page.locator('section', { has: headline });
      await expect(hero).toHaveCSS('padding-top', device.paddingTop);
      await expect(hero).toHaveCSS('padding-right', device.paddingRight);
      // One track per column, e.g. "376px 376px 376px".
      const tracks = new RegExp(`^${Array(device.columns).fill('[\\d.]+px').join(' ')}$`);
      await expect(page.locator('.oe-columns')).toHaveCSS('grid-template-columns', tracks);
    });
  }
});

/** The text of every script a page loads, read completely before the page is judged. */
async function scriptsOf(page: Page, path: string): Promise<string[]> {
  const bodies: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') bodies.push(response.text());
  });
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return Promise.all(bodies);
}

/** Strings found only in the editor: Puck's own interface, and our per-device fields. */
const EDITOR_MARKERS = ['viewport-zoom-auto', 'data-oe-field'];
const editorCode = (scripts: string[]) =>
  EDITOR_MARKERS.filter((marker) => scripts.some((source) => source.includes(marker)));

test.describe('the rendered page for search engines', () => {
  test.use({ locale: 'pl-PL' });

  test('has the title, description, landmarks, one h1 and a real link', async ({ page }) => {
    await page.goto('/dev/builder/render');

    await expect(page).toHaveTitle('Pewność siebie w pracy');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Praktyczny kurs dla osób, które robią świetną robotę, ale nie umieją o niej mówić.',
    );
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Dołącz za 497 zł' })).toHaveAttribute(
      'href',
      '#zapisy',
    );
    await expectAccessible(page, 'rendered page');
  });

  test('loads none of the editor code, which the editor itself does load', async ({ page }) => {
    expect(editorCode(await scriptsOf(page, '/dev/builder'))).toEqual(EDITOR_MARKERS);

    expect(editorCode(await scriptsOf(page, '/dev/builder/render'))).toEqual([]);
  });
});

/** The editor's per-device field for the selected block, by its label (the role query skips Puck's hidden copies). */
const field = (page: Page, label: string) => page.getByRole('group', { name: label });

async function selectHeadline(page: Page) {
  await page.goto('/dev/builder');
  await page.frameLocator('#preview-frame').getByRole('heading', { name: HEADLINE }).click();
  await expect(field(page, 'Rozmiar fontu (px)')).toBeVisible();
}

async function switchTo(page: Page, device: 'Desktop' | 'Tablet' | 'Telefon') {
  await page.getByRole('button', { name: `Przełącz na widok ${device}` }).click();
  await expect(field(page, 'Rozmiar fontu (px)')).toContainText(`Edytujesz: ${device}`);
}

test.describe('the editor', () => {
  test.use({ locale: 'pl-PL' });

  test('overrides a device, inherits and restores, and publishes the JSON', async ({ page }) => {
    await selectHeadline(page);
    const fontSize = field(page, 'Rozmiar fontu (px)');
    const sizeInput = fontSize.getByRole('spinbutton');
    const headline = page.frameLocator('#preview-frame').getByRole('heading', { name: HEADLINE });
    await expect(sizeInput).toHaveValue('44');

    await switchTo(page, 'Telefon');
    await expect(sizeInput).toHaveValue('30');
    await sizeInput.fill('26');
    await expect(headline).toHaveCSS('font-size', '26px');

    await switchTo(page, 'Desktop');
    await expect(sizeInput).toHaveValue('44');
    await expect(headline).toHaveCSS('font-size', '44px');

    await switchTo(page, 'Tablet');
    await expect(sizeInput).toHaveValue('38');
    const restore = fontSize.getByRole('button', { name: 'Przywróć dziedziczenie' });
    await restore.focus();
    await page.keyboard.press('Enter');
    await expect(sizeInput).toHaveValue('44');
    await expect(fontSize.getByText('Dziedziczone z: Desktop')).toBeVisible();
    await expect(headline).toHaveCSS('font-size', '44px');
    // The keyboard stays where it was.
    await expect(restore).toBeFocused();
    await expect(restore).toHaveAttribute('aria-disabled', 'true');

    // With the keyboard: Puck's own Publish was not a button (ADR 0019).
    const publish = page.getByRole('button', { name: 'Opublikuj' });
    await publish.focus();
    await page.keyboard.press('Enter');
    const published = page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' });
    await expect(published).toContainText('"fontSize":{"desktop":44,"mobile":26}');
    await page.keyboard.press('Escape');
    await expect(published).toBeHidden();
    await expect(publish).toBeFocused();
  });

  test('refuses a number out of range and keeps the value', async ({ page }) => {
    await selectHeadline(page);
    const fontSize = field(page, 'Rozmiar fontu (px)');
    const sizeInput = fontSize.getByRole('spinbutton');
    const headline = page.frameLocator('#preview-frame').getByRole('heading', { name: HEADLINE });

    await sizeInput.fill('');
    // Typed key by key: "25" is in range on the way to "250", which is not.
    await sizeInput.pressSequentially('250');

    await expect(sizeInput).toHaveAttribute('aria-invalid', 'true');
    await expect(fontSize.getByText('Wpisz liczbę od 8 do 200.')).toBeVisible();
    await expect(sizeInput).toHaveAccessibleDescription(/Wpisz liczbę od 8 do 200\./);
    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);

    await page.keyboard.press('Tab');
    await expect(sizeInput).toHaveValue('44');
    await expect(headline).toHaveCSS('font-size', '44px');
  });

  test('sets the alignment with the keyboard, and its fields pass axe', async ({ page }) => {
    await selectHeadline(page);
    const align = field(page, 'Wyrównanie');

    await align.getByRole('radio', { name: 'Do lewej' }).focus();
    await page.keyboard.press('ArrowRight');

    await expect(align.getByRole('radio', { name: 'Środek' })).toBeChecked();
    await expect(
      page.frameLocator('#preview-frame').getByRole('heading', { name: HEADLINE }),
    ).toHaveCSS('text-align', 'center');
    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});
