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
      const hero = page.locator('header', { has: headline });
      await expect(hero).toHaveCSS('padding-top', device.paddingTop);
      await expect(hero).toHaveCSS('padding-right', device.paddingRight);
      // One track per column, e.g. "376px 376px 376px".
      const tracks = new RegExp(`^${Array(device.columns).fill('[\\d.]+px').join(' ')}$`);
      const benefits = page.locator('[data-oe-id="Container-benefits-grid"]');
      await expect(benefits).toHaveCSS('grid-template-columns', tracks);
      await expect(benefits).toHaveCSS('column-gap', '24px');
      // The eyebrow is decoration, hidden on the phone only.
      const eyebrow = page.getByText(EYEBROW);
      await (device.width < 768 ? expect(eyebrow).toBeHidden() : expect(eyebrow).toBeVisible());
    });
  }

  test('renders landmarks, rich text, a table, definitions, a quote and an FAQ', async ({
    page,
  }) => {
    await page.goto('/dev/builder/render');

    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.locator('main > header')).toContainText(HEADLINE);
    await expect(page.locator('main > footer')).toBeVisible();
    const footerNav = page.getByRole('navigation', { name: 'Stopka' });
    await expect(footerNav.getByRole('link', { name: 'Regulamin' })).toHaveAttribute(
      'href',
      '/regulamin',
    );
    await expect(page.locator('strong', { hasText: 'świetną robotę' })).toBeVisible();

    const table = page.getByRole('table', { name: 'Program kursu' });
    await expect(table.getByRole('columnheader', { name: 'Temat' })).toBeVisible();
    await expect(table.getByRole('rowheader', { name: 'Tydzień 1' })).toBeVisible();
    await expect(page.locator('dl dt', { hasText: 'Czas trwania' })).toBeVisible();
    await expect(page.locator('dl dd', { hasText: '6 tygodni' })).toBeVisible();
    await expect(page.locator('figure blockquote')).toContainText('Wreszcie mówię');
    await expect(page.locator('figure figcaption')).toContainText('Marta, uczestniczka');

    // A decorative icon is hidden from screen readers.
    await expect(page.locator('[data-oe-id="Icon-scripts"] svg')).toHaveAttribute(
      'aria-hidden',
      'true',
    );

    // The FAQ opens without JavaScript.
    const answer = page.getByText('Tak, po ukończeniu wszystkich lekcji.');
    await expect(answer).toBeHidden();
    await page.getByText('Czy dostanę certyfikat?').click();
    await expect(answer).toBeVisible();
  });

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

/**
 * Strings found only in the editor: Puck's own interface, our style fields, and htmlparser2 (an error message of its
 * parser), which the public page runs on the server only (ADR 0022).
 */
// Puck's editor, the panel's fields, tiptap, and css-tree (the custom CSS parser compiles on the server for the page).
const EDITOR_MARKERS = [
  'viewport-zoom-auto',
  'data-oe-field',
  '.end() after done!',
  'Identifier is expected',
];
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
/**
 * A block in the preview, by its id: Puck's wrapper takes the click (its contents take no pointer events), as a
 * person's click lands on it.
 */
const block = (page: Page, id: string) => preview(page).locator(`[data-puck-component="${id}"]`);

/** Selects a block in the preview, the way a person clicks it, and waits for its fields. */
async function select(page: Page, which: 'headline' | 'button' | 'text') {
  await page.goto('/dev/builder');
  const { target, label } = {
    headline: { target: block(page, 'Heading-hero'), label: 'Nagłówek' },
    button: { target: block(page, 'Button-hero'), label: 'Przycisk' },
    text: { target: preview(page).getByText('Praktyczny kurs dla osób'), label: 'Tekst' },
  }[which];
  await target.click();
  await expect(page.getByRole('heading', { level: 2, name: label })).toBeVisible();
}

/** Opens the selected block's styles (the "Styl" tab) and the groups asked for (B3). */
async function openStyles(page: Page, ...groups: string[]) {
  await page.getByRole('tab', { name: 'Styl' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Stan elementu' })).toBeVisible();
  const panel = page.getByRole('tabpanel', { name: 'Styl' });
  for (const group of groups) {
    const toggle = panel.getByRole('button', { name: new RegExp(`^${group}`) });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  }
}

async function switchTo(
  page: Page,
  device: 'Bardzo szeroki' | 'Szeroki' | 'Desktop' | 'Tablet' | 'Telefon',
) {
  await page.getByRole('button', { name: `Przełącz na widok ${device}` }).click();
  await expect(page.getByRole('radiogroup', { name: 'Stan elementu' })).toContainText(
    `Edytujesz: ${device}`,
  );
}

test.describe('the editor', () => {
  test.use({ locale: 'pl-PL' });

  test('inherits across the five devices, overrides and restores, and publishes the JSON', async ({
    page,
  }) => {
    await select(page, 'headline');
    await openStyles(page, 'Typografia');
    const fontSize = field(page, 'Rozmiar fontu');
    const sizeInput = fontSize.getByRole('spinbutton');
    const headline = preview(page).getByRole('heading', { name: HEADLINE });
    await expect(sizeInput).toHaveValue('44');

    await switchTo(page, 'Bardzo szeroki');
    await expect(sizeInput).toHaveValue('52');
    await expect(fontSize).toContainText('Z: Szeroki');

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
    await expect(fontSize).toContainText('Z: Desktop');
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
    await openStyles(page, 'Tło');
    await page
      .getByRole('radiogroup', { name: 'Stan elementu' })
      .getByRole('radio', { name: 'Najechanie' })
      .check();
    const background = field(page, 'Kolor tła');

    await background.getByLabel('Kolor tła: Wybierz kolor').fill('#a5b4fc');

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
    await openStyles(page, 'Układ');
    await switchTo(page, 'Telefon');

    await field(page, 'Widoczność').getByRole('combobox').selectOption({ label: 'Ukryty' });

    await expect(field(page, 'Widoczność')).toContainText('wyszukiwarki');
    await expect(preview(page).getByText('Praktyczny kurs dla osób')).toBeHidden();
  });

  test('refuses a number out of range and keeps the value', async ({ page }) => {
    await select(page, 'headline');
    await openStyles(page, 'Typografia');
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

  test('picks a colour with the browser’s colour picker, beside the choice of a theme colour', async ({
    page,
  }) => {
    await select(page, 'button');
    await openStyles(page, 'Tło');
    const background = field(page, 'Kolor tła');
    const picker = background.getByLabel('Kolor tła: Wybierz kolor');
    const button = preview(page).getByRole('link', { name: 'Dołącz za 497 zł' });
    // The theme's primary colour, as the picker shows it.
    await expect(picker).toHaveValue('#4f46e5');

    await picker.fill('#be123c');

    await expect(button).toHaveCSS('background-color', 'rgb(190, 18, 60)');
    // An own colour now; there is no field to type one (the developer's request in B3).
    await expect(background.getByRole('combobox')).toHaveValue('');
    await expect(background.getByRole('textbox', { name: /HEX/ })).toHaveCount(0);
  });

  test('previews a colour while it is being picked, and saves it once, when the picker closes', async ({
    page,
  }) => {
    await select(page, 'button');
    await openStyles(page, 'Tło');
    const picker = field(page, 'Kolor tła').getByLabel('Kolor tła: Wybierz kolor');
    const button = preview(page).getByRole('link', { name: 'Dołącz za 497 zł' });
    const published = async () => {
      await page.getByRole('button', { name: 'Opublikuj' }).click();
      const dialog = page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' });
      const json = (await dialog.textContent()) ?? '';
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      return json;
    };

    // Dragging in the browser's picker: an input event for every colour it passes, then one change when it closes.
    await picker.evaluate((input: HTMLInputElement) => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      for (const color of ['#be123c', '#15803d', '#0369a1']) {
        setValue?.call(input, color);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    // The preview follows the picker; the page itself is not changed while it moves (the developer saw lag).
    await expect(button).toHaveCSS('background-color', 'rgb(3, 105, 161)');
    expect(await published()).not.toContain('#0369a1');

    await picker.evaluate((input: HTMLInputElement) => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(button).toHaveCSS('background-color', 'rgb(3, 105, 161)');
    expect(await published()).toContain('"backgroundColor":"#0369a1"');

    await page.getByRole('button', { name: 'Cofnij' }).click();
    await expect(button).toHaveCSS('background-color', 'rgb(79, 70, 229)');
  });

  test('changes one side of the padding and keeps the others from the base look', async ({
    page,
  }) => {
    await select(page, 'button');
    await openStyles(page, 'Odstępy');
    const top = page.getByRole('textbox', { name: 'Odstępy wewnętrzne: Góra' });
    await expect(top).toHaveValue('12');

    await top.fill('16');

    await expect(preview(page).getByRole('link', { name: 'Dołącz za 497 zł' })).toHaveCSS(
      'padding',
      '16px 20px 12px',
    );
  });

  test('changes the element of a container, and asks for a name for a navigation', async ({
    page,
  }) => {
    await page.goto('/dev/builder');
    await block(page, 'Heading-benefits').click();
    // Puck's action bar sits in the preview, over the selected block.
    await preview(page).getByRole('button', { name: 'Zaznacz element nadrzędny' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Kontener' })).toBeVisible();
    // The element and its name are the block's HTML: the "Zaawansowane" tab (B3).
    await page.getByRole('tab', { name: 'Zaawansowane' }).click();

    await page
      .getByRole('combobox', { name: 'Element HTML' })
      .selectOption({ label: 'Nawigacja (nav)' });

    // The warning is read with the field (Puck keeps hidden copies of fields, so the role query finds this one).
    const name = page.getByRole('textbox', { name: 'Nazwa dla czytników ekranu' });
    await expect(name).toHaveAccessibleDescription(
      /Nawigacja potrzebuje nazwy dla czytników ekranu\./,
    );
    await name.fill('Korzyści');
    await expect(name).not.toHaveAccessibleDescription(/Nawigacja potrzebuje nazwy/);
    await expect(preview(page).getByRole('navigation', { name: 'Korzyści' })).toBeVisible();

    // A plain div is never named, so the field goes away.
    await page
      .getByRole('combobox', { name: 'Element HTML' })
      .selectOption({ label: 'Bez znaczenia (div)' });
    await expect(name).toBeHidden();
  });

  test('formats rich text in the preview with the keyboard', async ({ page }) => {
    await select(page, 'text');
    // Puck shows the stored text until its rich text editor (tiptap, ProseMirror) has loaded; type into the editor.
    const editor = preview(page).locator('[data-oe-id="Text-hero"] .ProseMirror');
    await editor.click();
    await expect(editor).toBeFocused();

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+i');

    // The italic wraps the text around the bold part, so it comes in pieces.
    await expect(preview(page).locator('[data-oe-id="Text-hero"] em').first()).toBeVisible();
    await page.getByRole('button', { name: 'Opublikuj' }).click();
    await expect(page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' })).toContainText(
      '<em>Praktyczny kurs dla osób',
    );
  });

  test('edits a heading and a button label in place, in the preview', async ({ page }) => {
    await select(page, 'headline');
    const headline = preview(page).getByRole('heading', { level: 1 });
    await headline.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Nowy tytuł');

    await expect(headline).toHaveText('Nowy tytuł');
    await page.getByRole('button', { name: 'Opublikuj' }).click();
    await expect(page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' })).toContainText(
      '"text":"Nowy tytuł"',
    );
  });

  test('warns about a second h1 in the heading structure', async ({ page }) => {
    await page.goto('/dev/builder');
    const outline = page.getByRole('region', { name: 'Struktura nagłówków' });
    await expect(outline).toContainText('Mów o swoich sukcesach pewnie');
    await expect(outline).not.toContainText('Więcej niż jeden nagłówek h1');

    await block(page, 'Heading-benefits').click();
    await page
      .getByRole('combobox', { name: 'Poziom nagłówka' })
      .selectOption({ label: 'Nagłówek 1 (H1)' });

    await expect(page.getByRole('region', { name: 'Struktura nagłówków' })).toContainText(
      'Więcej niż jeden nagłówek h1',
    );
  });

  test('edits the table on the page: a cell in place, a "−" in a corner and a "+" on an edge', async ({
    page,
  }) => {
    await page.goto('/dev/builder');
    const table = preview(page).getByRole('table', { name: 'Program kursu' });
    // A click on a cell's text selects the table and edits the cell.
    await table.getByText('Twoje sukcesy na papierze').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Tabela' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Pewność w rozmowie');
    await expect(table.getByRole('cell', { name: 'Pewność w rozmowie' })).toBeVisible();

    // The pointer near the edge between the first two columns shows a "+" there (B3, the developer's request).
    const edge = await table
      .getByRole('columnheader', { name: 'Tydzień', exact: true })
      .boundingBox();
    expect(edge).not.toBeNull();
    if (!edge) return;
    await page.mouse.move(edge.x + edge.width, edge.y + edge.height * 3);
    const addColumn = preview(page).getByRole('button', { name: 'Wstaw kolumnę między 1 a 2' });
    await expect(addColumn).toHaveAttribute('data-oe-shown', '');
    await addColumn.click();
    const headers = table.getByRole('row').first().getByRole('columnheader');
    await expect(headers).toHaveCount(3);
    await expect(page.locator('[data-oe-announcer]')).toHaveText('Dodano kolumnę 2.');

    // The keyboard reaches every button; a focused one shows itself.
    const addRow = preview(page).getByRole('button', { name: 'Wstaw wiersz na końcu' });
    await addRow.focus();
    await expect(addRow).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(table.getByRole('row')).toHaveCount(5);
    await expect(addRow).toBeFocused();
    // The buttons are one toolbar: one stop for Tab, the arrow keys, Home and End between them.
    const toolbar = preview(page).getByRole('toolbar', { name: 'Wiersze i kolumny tabeli' });
    await page.keyboard.press('Home');
    await expect(toolbar.getByRole('button', { name: 'Wstaw kolumnę na początku' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(toolbar.getByRole('button', { name: 'Wstaw kolumnę między 1 a 2' })).toBeFocused();

    // A "−" in the new column's corner removes it; the focus goes to the next column's "−".
    await page.mouse.move(edge.x + edge.width + 20, edge.y + edge.height * 3);
    const removeColumn = preview(page).getByRole('button', { name: 'Usuń kolumnę 2' });
    await expect(removeColumn).toHaveAttribute('data-oe-shown', '');
    await removeColumn.click();
    await expect(headers).toHaveCount(2);
    await expect(page.locator('[data-oe-announcer]')).toHaveText('Usunięto kolumnę 2.');

    // The buttons and the size handles in the preview pass axe.
    const axe = await new AxeBuilder({ page })
      .include(['#preview-frame', '.oe-table-editor'])
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
    expect(axe.passes.map((v) => v.id)).toContain('aria-allowed-attr');

    await page.getByRole('button', { name: 'Opublikuj' }).click();
    const json = page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' });
    await expect(json).toContainText('{"text":"Pewność w rozmowie"}');
    await expect(json).toContainText('{"cells":[{"text":""},{"text":""}]}');
  });

  test('sizes a column and a row on the page per device: keys, a drag and the panel', async ({
    page,
  }) => {
    await page.goto('/dev/builder');
    const table = preview(page).getByRole('table', { name: 'Program kursu' });
    await table.getByText('Tydzień 1').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Tabela' })).toBeVisible();
    await openStyles(page, 'Tabela');
    const previewStyles = preview(page).locator('style[data-oe-page-styles]');

    // A click alone on a handle (no drag) leaves the size automatic.
    const second = preview(page).getByRole('separator', { name: 'Szerokość kolumny 2' });
    const secondBox = await second.boundingBox();
    if (secondBox) {
      await page.mouse.click(secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 4);
    }
    await expect(second).toHaveAttribute('aria-valuetext', 'automatyczna');

    // The keyboard: the handle starts from the width the preview shows.
    const width = preview(page).getByRole('separator', { name: 'Szerokość kolumny 1' });
    await expect(width).toHaveAttribute('aria-valuetext', 'automatyczna');
    await width.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(width).toHaveAttribute('aria-valuetext', /^\d+ %$/);
    const percent = await width.getAttribute('aria-valuenow');
    await expect
      .poll(() => previewStyles.textContent())
      .toContain(`[data-oe-id="Table-program"] tr>:nth-child(1){width:${percent}%}`);
    await expect(
      field(page, 'Szerokości kolumn').getByRole('spinbutton', { name: 'Kolumna 1 (%)' }),
    ).toHaveValue(String(percent));

    // A drag: the second row gets a height.
    const height = preview(page).getByRole('separator', { name: 'Wysokość wiersza 2' });
    const box = await height.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      // Not in the middle of the edge: the "+" that adds a row stays there.
      await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2 + 40, { steps: 5 });
      await page.mouse.up();
    }
    await expect(height).toHaveAttribute('aria-valuetext', /^\d+ px$/);
    await expect
      .poll(() => previewStyles.textContent())
      .toMatch(/\[data-oe-row="1"\]\{height:\d+px\}/);

    // The phone inherits the width, and gets its own from the panel.
    await switchTo(page, 'Telefon');
    await expect(width).toHaveAttribute('aria-valuenow', String(percent));
    await field(page, 'Szerokości kolumn')
      .getByRole('spinbutton', { name: 'Kolumna 2 (%)' })
      .fill('40');
    await expect
      .poll(() => previewStyles.textContent())
      .toMatch(/@media \(max-width:767\.98px\)\{[^@]*tr>:nth-child\(2\)\{width:40%\}/);
  });

  test('sets the alignment with the keyboard, and its fields pass axe', async ({ page }) => {
    await select(page, 'headline');
    await openStyles(page, 'Typografia');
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
