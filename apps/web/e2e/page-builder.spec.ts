import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './support';

// PLAN 1.9 and 1.10 (B1), ADR 0019 and 0020: the page builder prototype. Five devices: desktop is the base, the
// tablet and phone inherit downwards, the wide and ultra-wide screens upwards; each look also has hover, focus and
// active states. The stored JSON is rendered on the server with one compiled stylesheet, without JavaScript.

const HEADLINE = 'Mów o swoich sukcesach pewnie';
const EYEBROW = 'Kurs online · 9 lekcji';

const WIDE = {
  fontSize: '52px',
  align: 'left',
  paddingTop: '40px',
  paddingRight: '40px',
  columns: 3,
};
const DESKTOP = { ...WIDE, fontSize: '44px' };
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
// Both sides of every breakpoint of docs/design-system.json: 768, 1024, 1280 and 1536 px.
const WIDTHS = [
  { width: 1600, ...WIDE },
  { width: 1536, ...WIDE },
  { width: 1535, ...WIDE },
  { width: 1280, ...WIDE },
  { width: 1279, ...DESKTOP },
  { width: 1024, ...DESKTOP },
  { width: 1023, ...TABLET },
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
      // The eyebrow is decoration, hidden on the phone only.
      const eyebrow = page.getByText(EYEBROW);
      await (device.width < 768 ? expect(eyebrow).toBeHidden() : expect(eyebrow).toBeVisible());
    });
  }

  test('styles the button when hovered and when focused from the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/dev/builder/render');
    const button = page.getByRole('link', { name: 'Dołącz za 497 zł' });
    // Theme colours: primary, primaryHover, primaryActive.
    await expect(button).toHaveCSS('background-color', 'rgb(79, 70, 229)');

    await button.hover();
    await expect(button).toHaveCSS('background-color', 'rgb(67, 56, 202)');

    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS('background-color', 'rgb(55, 48, 163)');
  });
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

/** Strings found only in the editor: Puck's own interface, and our style fields. */
const EDITOR_MARKERS = ['viewport-zoom-auto', 'data-oe-field'];
const editorCode = (scripts: string[]) =>
  EDITOR_MARKERS.filter((marker) => scripts.some((source) => source.includes(marker)));

test.describe('the rendered page for search engines', () => {
  test.use({ locale: 'pl-PL' });

  test('has the title, description, landmarks, one h1, a real link and its stylesheet in the head', async ({
    page,
  }) => {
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
    // React puts the page's compiled stylesheet in the head (`<style href precedence>`).
    await expect(page.locator('head style[data-href^="oe-page-"]')).toHaveCount(1);
    await expectAccessible(page, 'rendered page');
  });

  test('loads none of the editor code, which the editor itself does load', async ({ page }) => {
    expect(editorCode(await scriptsOf(page, '/dev/builder'))).toEqual(EDITOR_MARKERS);

    expect(editorCode(await scriptsOf(page, '/dev/builder/render'))).toEqual([]);
  });
});

/** A style field of the selected block, by its label (the role query skips Puck's hidden copies). */
const field = (page: Page, label: string) => page.getByRole('group', { name: label });
const preview = (page: Page) => page.frameLocator('#preview-frame');

/** Selects a block in the preview, the way a person clicks it, and waits for its fields. */
async function select(page: Page, block: 'headline' | 'button' | 'text') {
  await page.goto('/dev/builder');
  const { target, label } = {
    headline: { target: preview(page).getByRole('heading', { name: HEADLINE }), label: 'Nagłówek' },
    // Puck wraps every block in a button that takes the click; the link inside it does not.
    button: {
      target: preview(page).getByRole('button', { name: 'Dołącz za 497 zł', exact: true }),
      label: 'Przycisk',
    },
    text: { target: preview(page).getByText('Praktyczny kurs dla osób'), label: 'Tekst' },
  }[block];
  await target.click();
  await expect(page.getByRole('heading', { level: 2, name: label })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Stan elementu' })).toBeVisible();
}

async function switchTo(
  page: Page,
  device: 'Bardzo szeroki' | 'Szeroki' | 'Desktop' | 'Tablet' | 'Telefon',
) {
  await page.getByRole('button', { name: `Przełącz na widok ${device}` }).click();
  await expect(page.getByRole('group', { name: 'Stan elementu' })).toContainText(
    `Edytujesz: ${device}`,
  );
}

test.describe('the editor', () => {
  test.use({ locale: 'pl-PL' });

  test('inherits across the five devices, overrides and restores, and publishes the JSON', async ({
    page,
  }) => {
    await select(page, 'headline');
    const fontSize = field(page, 'Rozmiar fontu');
    const sizeInput = fontSize.getByRole('spinbutton');
    const headline = preview(page).getByRole('heading', { name: HEADLINE });
    await expect(sizeInput).toHaveValue('44');

    await switchTo(page, 'Bardzo szeroki');
    await expect(sizeInput).toHaveValue('52');
    await expect(fontSize).toContainText('Dziedziczone z: Szeroki');

    await switchTo(page, 'Telefon');
    await expect(sizeInput).toHaveValue('30');
    await sizeInput.fill('26');
    await expect(headline).toHaveCSS('font-size', '26px');

    await switchTo(page, 'Tablet');
    await expect(sizeInput).toHaveValue('38');
    const restore = fontSize.getByRole('button', { name: 'Przywróć dziedziczenie' });
    await restore.focus();
    await page.keyboard.press('Enter');
    await expect(sizeInput).toHaveValue('44');
    await expect(fontSize).toContainText('Dziedziczone z: Desktop');
    await expect(headline).toHaveCSS('font-size', '44px');
    await expect(restore).toBeFocused();
    await expect(restore).toHaveAttribute('aria-disabled', 'true');

    // With the keyboard: Puck's own Publish was not a button (ADR 0019).
    const publish = page.getByRole('button', { name: 'Opublikuj' });
    await publish.focus();
    await page.keyboard.press('Enter');
    const published = page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' });
    await expect(published).toContainText(
      '"mobile":{"normal":{"fontSize":{"value":26,"unit":"px"}}}',
    );
    await page.keyboard.press('Escape');
    await expect(published).toBeHidden();
    await expect(publish).toBeFocused();
  });

  test('styles the hover state and warns about low contrast', async ({ page }) => {
    await select(page, 'button');
    await page
      .getByRole('group', { name: 'Stan elementu' })
      .getByRole('radio', { name: 'Najechanie' })
      .check();
    const background = field(page, 'Kolor tła');

    await background.getByRole('textbox', { name: 'Kolor (HEX, rgb lub hsl)' }).fill('#a5b4fc');

    // White text on #a5b4fc: about 2:1.
    await expect(
      page.getByText(/Kontrast tekstu i tła \d+(?:[.,]\d+)?:1 jest za niski/),
    ).toBeVisible();
    const previewStyles = preview(page).locator('style[data-oe-page-styles]');
    await expect
      .poll(() => previewStyles.textContent())
      .toMatch(/"Button-hero"\]:hover\{[^}]*background-color:#a5b4fc/);
    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  test('warns before hiding a block on a device', async ({ page }) => {
    await select(page, 'text');
    await switchTo(page, 'Telefon');

    await field(page, 'Widoczność').getByRole('combobox').selectOption({ label: 'Ukryty' });

    await expect(field(page, 'Widoczność')).toContainText('wyszukiwarki');
    await expect(preview(page).getByText('Praktyczny kurs dla osób')).toBeHidden();
  });

  test('refuses a number out of range and keeps the value', async ({ page }) => {
    await select(page, 'headline');
    const fontSize = field(page, 'Rozmiar fontu');
    const sizeInput = fontSize.getByRole('spinbutton');
    const headline = preview(page).getByRole('heading', { name: HEADLINE });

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

  test('refuses a colour it cannot read and keeps the colour', async ({ page }) => {
    await select(page, 'button');
    const background = field(page, 'Kolor tła');
    const colorInput = background.getByRole('textbox', { name: 'Kolor (HEX, rgb lub hsl)' });
    const button = preview(page).getByRole('link', { name: 'Dołącz za 497 zł' });
    await expect(colorInput).toHaveValue('#4F46E5');

    await colorInput.fill('');
    // "#a5b" is a colour on the way to "#a5b4", which is not.
    await colorInput.pressSequentially('#a5b4');

    await expect(background.getByText('Wpisz kolor jako HEX, rgb() lub hsl().')).toBeVisible();
    await expect(colorInput).toHaveAccessibleDescription(/Wpisz kolor jako HEX/);
    await page.keyboard.press('Tab');
    await expect(colorInput).toHaveValue('#4F46E5');
    await expect(button).toHaveCSS('background-color', 'rgb(79, 70, 229)');
  });

  test('changes one side of the padding and keeps the others from the base look', async ({
    page,
  }) => {
    await select(page, 'button');
    const top = field(page, 'Odstępy wewnętrzne').getByRole('spinbutton', { name: 'Góra' });
    await expect(top).toHaveValue('12');

    await top.fill('16');

    await expect(preview(page).getByRole('link', { name: 'Dołącz za 497 zł' })).toHaveCSS(
      'padding',
      '16px 20px 12px',
    );
  });

  test('sets the alignment with the keyboard, and its fields pass axe', async ({ page }) => {
    await select(page, 'headline');
    const align = field(page, 'Wyrównanie');

    await align.getByRole('radio', { name: 'Do lewej' }).focus();
    await page.keyboard.press('ArrowRight');

    await expect(align.getByRole('radio', { name: 'Do środka' })).toBeChecked();
    await expect(preview(page).getByRole('heading', { name: HEADLINE })).toHaveCSS(
      'text-align',
      'center',
    );
    const { violations } = await new AxeBuilder({ page })
      .include('[data-oe-field]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});
