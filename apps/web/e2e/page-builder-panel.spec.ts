import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// PLAN 1.10 (B3), ADR 0019 and 0024: the builder's style panel. The mockup's tabs, almost every CSS property per
// device (transforms and transitions included), the box model as the browser's developer tools draw it, copying
// styles, and inserting and moving blocks without dragging.

const preview = (page: Page) => page.frameLocator('#preview-frame');
/** A block in the preview, by its id: Puck's wrapper takes the click. */
const block = (page: Page, id: string) => preview(page).locator(`[data-puck-component="${id}"]`);
const field = (page: Page, label: string) => page.getByRole('group', { name: label });
const announcer = (page: Page) => page.locator('[data-oe-announcer]');
const stylesheet = (page: Page) => preview(page).locator('style[data-oe-page-styles]');

async function selectHeadline(page: Page) {
  await page.goto('/dev/builder');
  await block(page, 'Heading-hero').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Nagłówek' })).toBeVisible();
}

async function selectButton(page: Page) {
  await page.goto('/dev/builder');
  await block(page, 'Button-hero').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Przycisk' })).toBeVisible();
}

async function openStyles(page: Page, ...groups: string[]) {
  await page.getByRole('tab', { name: 'Styl' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Stan elementu' })).toBeVisible();
  const panel = page.getByRole('tabpanel', { name: 'Styl' });
  for (const group of groups) {
    const toggle = panel.getByRole('button', { name: new RegExp(`^${group}`) });
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  }
}

test.describe('the style panel', () => {
  test.use({ locale: 'pl-PL' });

  test('has the mockup’s tabs, moved between with the arrow keys and kept for the next block', async ({
    page,
  }) => {
    await selectHeadline(page);
    const tabs = page.getByRole('tablist', { name: 'Ustawienia elementu' });
    await expect(tabs.getByRole('tab', { name: 'Treść' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('combobox', { name: 'Poziom nagłówka' })).toBeVisible();

    await tabs.getByRole('tab', { name: 'Treść' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: 'Styl' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('radiogroup', { name: 'Stan elementu' })).toBeVisible();

    await preview(page).getByText('Praktyczny kurs dla osób').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Tekst' })).toBeVisible();
    await expect(tabs.getByRole('tab', { name: 'Styl' })).toHaveAttribute('aria-selected', 'true');

    await tabs.getByRole('tab', { name: 'Zaawansowane' }).click();
    // Every block has its classes and its own CSS there (B4).
    const advancedTab = page.getByRole('tabpanel', { name: 'Zaawansowane' });
    await expect(advancedTab.getByRole('group', { name: 'Klasy' })).toBeVisible();
    await expect(advancedTab.getByRole('textbox', { name: 'Własny CSS' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Kopiuj style' })).toBeVisible();
  });

  test('edits the box model as the developer tools do: typed, stepped, Escape and a wrong value', async ({
    page,
  }) => {
    await selectHeadline(page);
    await openStyles(page, 'Odstępy');
    const headline = preview(page).getByRole('heading', { name: 'Mów o swoich sukcesach pewnie' });
    const bottom = page.getByRole('textbox', { name: 'Margines: Dół' });
    const before = await headline.evaluate((element) => getComputedStyle(element).marginBottom);
    // The content box's size, measured in the preview.
    await expect(page.getByRole('group', { name: 'Model pudełkowy' })).toContainText(
      /Zawartość: \d+(\.\d)? × \d+(\.\d)?/,
    );

    await bottom.fill('24');
    await expect(headline).toHaveCSS('margin-bottom', '24px');
    await bottom.press('ArrowUp');
    await expect(bottom).toHaveValue('25');
    await bottom.press('Shift+ArrowUp');
    await expect(headline).toHaveCSS('margin-bottom', '35px');

    // Escape brings back the value from before the edit.
    await bottom.press('Escape');
    await expect(headline).toHaveCSS('margin-bottom', before);

    await bottom.fill('abc');
    await expect(bottom).toHaveAttribute('aria-invalid', 'true');
    await expect(bottom).toHaveAccessibleDescription(/Tej wartości nie można użyć/);
    await page.keyboard.press('Tab');
    await expect(headline).toHaveCSS('margin-bottom', before);

    // A margin may be automatic.
    await page.getByRole('textbox', { name: 'Margines: Lewo' }).fill('auto');
    await expect
      .poll(() => stylesheet(page).textContent())
      .toContain('[data-oe-id="Heading-hero"]{margin:0px 0px 0px auto');
  });

  test('sets a transform, a shadow, a gradient and a transition, and a value per device', async ({
    page,
  }) => {
    await selectButton(page);
    await openStyles(page, 'Transformacje', 'Efekty', 'Tło', 'Przejścia');

    await page.getByRole('spinbutton', { name: 'Obrót (°)' }).fill('3');
    await page.getByRole('button', { name: 'Cienie: Dodaj cień' }).click();
    await page.getByRole('button', { name: 'Gradient tła: Dodaj gradient' }).click();
    await page.getByRole('button', { name: 'Przejścia: Dodaj przejście' }).click();

    const css = () => stylesheet(page).textContent();
    await expect.poll(css).toContain('transform:rotate(3deg)');
    await expect.poll(css).toContain('box-shadow:0px 4px 12px 0px #0f172a33');
    await expect
      .poll(css)
      .toContain('background-image:linear-gradient(180deg,#ffffff 0%,var(--primary) 100%)');
    await expect
      .poll(css)
      .toContain(
        '@media (prefers-reduced-motion:no-preference){[data-oe-id="Button-hero"]{transition:all 200ms ease 0ms}}',
      );

    // A transition only for visitors who have not asked their system for less motion.
    const button = preview(page).getByRole('link', { name: 'Dołącz za 497 zł' });
    await expect(button).toHaveCSS('transition-duration', '0.2s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(button).toHaveCSS('transition-duration', '0s');

    // The phone gets its own opacity.
    await page.getByRole('button', { name: 'Przełącz na widok Telefon' }).click();
    await page.getByRole('spinbutton', { name: 'Krycie' }).fill('0.5');
    await expect.poll(css).toMatch(/@media \(max-width:767\.98px\)\{[^@]*opacity:0\.5/);
  });

  test('warns when the keyboard focus look hides the outline and shows nothing else', async ({
    page,
  }) => {
    await selectButton(page);
    await openStyles(page, 'Tło', 'Obramowanie');
    await page
      .getByRole('radiogroup', { name: 'Stan elementu' })
      .getByRole('radio', { name: 'Fokus' })
      .check();
    const warning = page
      .getByRole('tabpanel', { name: 'Styl' })
      .getByText('Fokus z klawiatury jest niewidoczny');

    await field(page, 'Styl obrysu').getByRole('combobox').selectOption({ label: 'Brak' });
    // The sample's button changes its background when focused: the focus still shows.
    await expect(warning).toBeHidden();

    await page.getByRole('button', { name: 'Przywróć dziedziczenie: Kolor tła' }).click();
    await expect(warning).toBeVisible();
  });

  test('copies a block’s styles and pastes them onto another, leaving out what it does not have', async ({
    page,
  }) => {
    await selectHeadline(page);
    await preview(page).getByRole('button', { name: 'Zaznacz element nadrzędny' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Kontener' })).toBeVisible();
    await page.getByRole('tab', { name: 'Zaawansowane' }).click();
    await page.getByRole('button', { name: 'Kopiuj style' }).click();
    await expect(announcer(page)).toHaveText('Skopiowano style: Kontener.');

    await block(page, 'Icon-scripts').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Ikona' })).toBeVisible();
    await page.getByRole('button', { name: 'Wklej style' }).click();

    // An icon has no alignment of text.
    await expect(announcer(page)).toHaveText(
      'Wklejono style. Pominięto właściwości, których ten element nie ma: Wyrównanie.',
    );
    await expect
      .poll(() => stylesheet(page).textContent())
      .toContain('[data-oe-id="Icon-scripts"]{padding:40px 40px 40px 40px}');
  });
});

test.describe('blocks without dragging (ADR 0019)', () => {
  test.use({ locale: 'pl-PL' });

  test('inserts a block from the list with the keyboard, after the selected block or into a container', async ({
    page,
  }) => {
    await selectHeadline(page);
    // Enter on the block in the list (Puck's draggable item).
    await page
      .getByRole('button', { name: 'Tekst', exact: true })
      .and(page.locator('[data-puck-drawer-item]'))
      .focus();
    await page.keyboard.press('Enter');
    await expect(announcer(page)).toHaveText('Wstawiono Tekst za: Nagłówek.');
    await expect(page.getByRole('heading', { level: 2, name: 'Tekst' })).toBeVisible();

    await preview(page).getByRole('button', { name: 'Zaznacz element nadrzędny' }).click();
    // The "+" beside the block's name, for a pointer.
    await page.getByTestId('drawer-item:Button').getByTitle('Wstaw: Przycisk').click();
    await expect(announcer(page)).toHaveText('Wstawiono Przycisk do: Kontener.');
    await expect(page.getByRole('heading', { level: 2, name: 'Przycisk' })).toBeVisible();
  });

  test('moves a block with the keyboard: up, out of its container and into the one above', async ({
    page,
  }) => {
    await selectButton(page);
    const up = preview(page).getByRole('button', { name: 'Przesuń w górę' });
    await up.focus();
    await page.keyboard.press('Enter');
    await expect(announcer(page)).toHaveText('Przeniesiono Przycisk: miejsce 3 z 4.');
    await expect(up).toBeFocused();

    await preview(page).getByRole('button', { name: 'Wynieś z kontenera' }).press('Enter');
    await expect(announcer(page)).toHaveText('Przeniesiono Przycisk: miejsce 2 z 8.');

    await preview(page)
      .getByRole('button', { name: 'Przenieś do kontenera powyżej' })
      .press('Enter');
    await expect(announcer(page)).toHaveText('Przeniesiono Przycisk: miejsce 4 z 4.');

    await page.getByRole('button', { name: 'Opublikuj' }).click();
    // The button is back in the hero, now last again.
    await expect(page.getByRole('dialog', { name: 'Opublikowana strona (JSON)' })).toContainText(
      /"Text-hero".*"Button-hero"/,
    );
  });
});

test.describe('the whole editor', () => {
  test.use({ locale: 'pl-PL' });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`passes axe with a block selected, in the ${colorScheme} theme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await selectButton(page);
      await openStyles(page, 'Odstępy', 'Typografia');
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
      ).toEqual([]);
    });
  }
});
