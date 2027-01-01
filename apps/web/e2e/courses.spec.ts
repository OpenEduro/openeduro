import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  alertBox,
  chooseFiles,
  expectAccessible,
  hydrated,
  pngImage,
  signInAsAnna,
} from './support';

// PLAN item 2.1 on the demo platform: the course list, a new course, the program with its module and lesson dialogs,
// the lesson editor, the course settings, publishing, the panel search and the dashboard (mockups CourseList,
// NewCourse, CourseEditor, ModuleEditor, LessonEditor, CourseSettings). The e2e database is reused between runs, so
// every course gets this run's own titles and addresses. The empty states live in e2e/fresh-install.
test.use({ locale: 'pl-PL' });

const run = randomUUID().slice(0, 8);

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const snackbar = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;

/** Creates an empty course through the NewCourse screen and returns its id; the page ends on its program. */
async function newCourse(page: Page, title: string, slug: string): Promise<string> {
  await page.goto('/admin/courses/new');
  await hydrated(page.getByRole('button', { name: 'Utwórz kurs' }));
  await page.getByRole('textbox', { name: 'Nazwa kursu' }).fill(title);
  await page.getByRole('textbox', { name: 'Adres kursu' }).fill(slug);
  await page.getByRole('button', { name: 'Utwórz kurs' }).click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(title);
  return new URL(page.url()).pathname.split('/').at(-1) ?? '';
}

/** Adds a module through the "+ Moduł" dialog of the program. */
async function addModule(page: Page, title: string): Promise<void> {
  const add = page.getByRole('button', { name: '+ Moduł' });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowy moduł' });
  await dialog.getByRole('textbox', { name: 'Nazwa modułu' }).fill(title);
  await dialog.getByRole('button', { name: 'Dodaj moduł' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(moduleSection(page, title)).toBeVisible();
}

/** Adds a lesson through a module's "+ Dodaj lekcję" dialog; it opens the editor, which is closed again. */
async function addLesson(
  page: Page,
  moduleTitle: string,
  title: string,
  kind: 'Wideo' | 'Tekst' | 'Audio' = 'Wideo',
): Promise<void> {
  const add = page.getByRole('button', { name: `Dodaj lekcję do modułu ${moduleTitle}` });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa lekcja' });
  await dialog.getByRole('textbox', { name: 'Tytuł lekcji' }).fill(title);
  await dialog.getByRole('radio', { name: kind }).click();
  await dialog.getByRole('button', { name: 'Dodaj lekcję' }).click();
  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  await expect(editorTitle(page)).toContainText(title);
  await page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(lessonList(page, moduleTitle).getByRole('link', { name: title })).toBeVisible();
}

const moduleSection = (page: Page, title: string) => page.getByRole('region', { name: title });
const moduleTitles = (page: Page) => page.getByRole('main').getByRole('heading', { level: 2 });
const lessonList = (page: Page, moduleTitle: string) =>
  page.getByRole('list', { name: `Lekcje modułu ${moduleTitle}` });
const lessonRows = (page: Page, moduleTitle: string) =>
  lessonList(page, moduleTitle).getByRole('listitem');
const editorTitle = (page: Page) => page.getByRole('dialog').getByRole('heading').first();

/**
 * Drags with the mouse in small steps, as a person does; the program reacts once the pointer has moved a little.
 * `below` drops past the lower edge of the target instead of on its middle.
 */
async function drag(
  page: Page,
  from: Locator,
  to: Locator,
  { below = false }: { below?: boolean } = {},
): Promise<void> {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error('Nothing to drag');
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  const targetY = below ? end.y + end.height * 1.2 : end.y + end.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 8, { steps: 4 });
  await page.mouse.move(end.x + end.width / 2, targetY, { steps: 20 });
  await page.mouse.move(end.x + end.width / 2, targetY + 2, { steps: 2 });
  await page.mouse.up();
}

/**
 * What the program announced after the last move (a visually hidden status). dnd-kit keeps an empty live region of
 * its own next to it, which the program leaves silent.
 */
const announcement = (page: Page) =>
  page.getByRole('main').getByRole('status').filter({ hasText: /\S/ });

const dragHandle = (row: Locator) => row.locator('[data-drag-handle]');

/** Waits until the program has saved its new order (it is busy meanwhile). */
async function orderSaved(page: Page): Promise<void> {
  await expect(page.getByRole('main').locator('[aria-busy="true"]')).toHaveCount(0);
}

test('a new course: inline errors, a taken address and a copy of another course', async ({
  page,
}) => {
  const title = `Asertywna komunikacja ${run}`;
  const slug = `asertywna-${run}`;
  // The panel "Produkty" (D4): "+ Nowy" offers a course.
  await page.goto('/admin/products');
  const newItem = page.getByRole('button', { name: '+ Nowy' });
  await hydrated(newItem);
  await newItem.click();
  await expect(newItem).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('link', { name: 'Kurs', exact: true }).click();

  await expect(page).toHaveURL(/\/admin\/courses\/new$/);
  await expect(page).toHaveTitle('Nowy kurs · OpenEduro');
  await expect(heading(page)).toHaveText('Nowy kurs');
  await expect(page.getByRole('link', { name: 'Wróć: Kursy' })).toHaveAttribute(
    'href',
    '/admin/courses',
  );
  const create = page.getByRole('button', { name: 'Utwórz kurs' });
  await hydrated(create);
  const name = page.getByRole('textbox', { name: 'Nazwa kursu' });
  const address = page.getByRole('textbox', { name: 'Adres kursu' });

  // Errors appear under their fields and the first one takes the focus; there is no summary.
  await create.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(address).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(alertBox(page)).toHaveCount(0);
  await name.fill('Ab');
  await address.fill('Zły adres');
  await expect(name).toHaveAccessibleDescription('Minimum 3 znaki.');
  await expect(address).toHaveAccessibleDescription(
    'Tylko małe litery, cyfry i pojedyncze myślniki.',
  );
  await name.fill(title);
  await address.fill(slug);
  await expect(page.getByText(`${title.length}/120`)).toBeVisible();
  await expect(address).toHaveAccessibleDescription(new RegExp(`/courses/${slug}$`));
  await expect(page.getByRole('combobox', { name: 'Język kursu' })).toHaveAccessibleDescription(
    'Tłumaczenia dodasz później w Ustawieniach kursu.',
  );
  await expectAccessible(page, 'new course');
  await create.click();

  // The new course opens on its empty program.
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(title);
  await expect(page.getByText('Kurs online · szkic · 0 modułów · 0 lekcji')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Dodaj pierwszy moduł' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sekcje kursu' }).getByRole('link')).toHaveText(
    ['Program', 'Kursanci', 'Oceny', 'Certyfikat', 'Ustawienia'],
  );
  await addModule(page, 'Moduł 1 · Fundamenty');
  await addLesson(page, 'Moduł 1 · Fundamenty', 'Skąd bierze się niepewność');

  // The address belongs to that course now.
  await page.goto('/admin/courses/new');
  await hydrated(create);
  await name.fill(`Kopia ${run}`);
  await address.fill(slug);
  await create.click();
  await expect(address).toHaveAccessibleDescription('Ten adres ma już inny kurs.');
  await expect(address).toBeFocused();

  // A copy takes the program of the chosen course.
  await address.fill(`kopia-${run}`);
  await page.getByRole('radio', { name: /^Kopia kursu/ }).click();
  const source = page.getByRole('combobox', { name: 'Kurs do skopiowania' });
  await create.click();
  await expect(source).toHaveAccessibleDescription('Wybierz kurs do skopiowania.');
  await expect(source).toBeFocused();
  await source.selectOption({ label: title });
  await expect(source).toHaveAccessibleDescription(
    'Kopiujemy program i ustawienia, bez kursantów i sprzedaży.',
  );
  await create.click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(`Kopia ${run}`);
  await expect(moduleTitles(page)).toHaveText(['Moduł 1 · Fundamenty']);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([/Skąd bierze się niepewność/]);
  await expectAccessible(page, 'program');
});

test('a new course: the address follows the name until the creator types one', async ({ page }) => {
  const title = `Łódź – Pewność Siebie ${run}`;
  const slug = `lodz-pewnosc-siebie-${run}`;
  await page.goto('/admin/courses/new');
  const create = page.getByRole('button', { name: 'Utwórz kurs' });
  await hydrated(create);
  const name = page.getByRole('textbox', { name: 'Nazwa kursu' });
  const address = page.getByRole('textbox', { name: 'Adres kursu' });

  // The address is built from the name, and the course is saved with it.
  await name.fill(title);
  await expect(address).toHaveValue(slug);
  await expect(address).toHaveAccessibleDescription(new RegExp(`/courses/${slug}$`));
  await create.click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(title);
  await page
    .getByRole('navigation', { name: 'Sekcje kursu' })
    .getByRole('link', { name: 'Ustawienia' })
    .click();
  await expect(page.getByRole('textbox', { name: 'Adres kursu' })).toHaveValue(slug);

  // The same name gives a taken address; a new name moves the address on and clears the error.
  await page.goto('/admin/courses/new');
  await hydrated(create);
  await name.fill(title);
  await create.click();
  await expect(address).toHaveAccessibleDescription('Ten adres ma już inny kurs.');
  await name.fill(`${title} 2`);
  await expect(address).toHaveValue(`${slug}-2`);
  await expect(address).toHaveAccessibleDescription(new RegExp(`/courses/${slug}-2$`));

  // An address the creator typed stays; an emptied one follows the name again.
  await address.fill(`moj-kurs-${run}`);
  await name.fill(`Inna nazwa ${run}`);
  await expect(address).toHaveValue(`moj-kurs-${run}`);
  await address.fill('');
  await name.fill(`Asertywność ${run}`);
  await expect(address).toHaveValue(`asertywnosc-${run}`);
});

test('the program: module dialog, lessons, order by keyboard and by dragging, deleting modules', async ({
  page,
}) => {
  await newCourse(page, `Program ${run}`, `program-${run}`);

  // The module dialog validates only itself.
  await page.getByRole('button', { name: '+ Moduł' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nowy moduł' });
  const moduleName = dialog.getByRole('textbox', { name: 'Nazwa modułu' });
  await expect(moduleName).toBeFocused();
  await dialog.getByRole('button', { name: 'Dodaj moduł' }).click();
  await expect(moduleName).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(moduleName).toBeFocused();
  await moduleName.fill('A');
  await expect(moduleName).toHaveAccessibleDescription('Minimum 2 znaki.');
  await moduleName.fill('Moduł 1 · Fundamenty');
  await dialog.getByRole('combobox', { name: 'Dostępny' }).selectOption({
    label: 'X dni po zapisie',
  });
  const days = dialog.getByRole('textbox', { name: 'Liczba dni po zapisie' });
  await dialog.getByRole('button', { name: 'Dodaj moduł' }).click();
  await expect(days).toHaveAccessibleDescription('To pole jest wymagane.');
  await days.fill('0');
  await expect(days).toHaveAccessibleDescription('Najmniejsza wartość to 1 dzień.');
  await days.fill('400');
  await expect(days).toHaveAccessibleDescription('Największa wartość to 365 dni.');
  await days.fill('7');
  await expectAccessible(page, 'module dialog');
  await dialog.getByRole('button', { name: 'Dodaj moduł' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(snackbar(page, 'Dodano moduł.')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Moduł' })).toBeFocused();
  await expect(moduleSection(page, 'Moduł 1 · Fundamenty')).toContainText('Dostępny od 7. dnia');

  // The release is kept: the dialog opens with it.
  await page.getByRole('button', { name: 'Edytuj moduł Moduł 1 · Fundamenty' }).click();
  const edit = page.getByRole('dialog', { name: 'Edytuj moduł' });
  await expect(edit.getByRole('textbox', { name: 'Liczba dni po zapisie' })).toHaveValue('7');
  await edit.getByRole('button', { name: 'Anuluj' }).click();
  await expect(edit).toHaveCount(0);

  await addModule(page, 'Moduł 2 · Praktyka');
  await addLesson(page, 'Moduł 1 · Fundamenty', 'Lekcja pierwsza');
  await addLesson(page, 'Moduł 1 · Fundamenty', 'Lekcja druga', 'Tekst');
  await addLesson(page, 'Moduł 2 · Praktyka', 'Lekcja trzecia', 'Audio');
  await expect(page.getByText(/· 2 moduły · 3 lekcje$/)).toBeVisible();
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([
    /Lekcja pierwsza.*Wideo/,
    /Lekcja druga.*Tekst/,
  ]);

  // The ends of the course cannot move further.
  await expect(
    page.getByRole('button', { name: 'Przenieś wyżej: Moduł 1 · Fundamenty' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Przenieś wyżej: Lekcja pierwsza' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Przenieś niżej: Lekcja trzecia' })).toBeDisabled();

  // ↑ and ↓ by keyboard; the focus stays on the moved lesson, also when it changes module.
  const down = page.getByRole('button', { name: 'Przenieś niżej: Lekcja pierwsza' });
  await down.focus();
  await page.keyboard.press('Enter');
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([
    /Lekcja druga/,
    /Lekcja pierwsza/,
  ]);
  await expect(down).toBeFocused();
  await expect(announcement(page)).toHaveText(
    'Lekcja pierwsza: pozycja 2 z 2 w module Moduł 1 · Fundamenty',
  );
  await page.keyboard.press('Enter');
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([/Lekcja druga/]);
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveText([
    /Lekcja pierwsza/,
    /Lekcja trzecia/,
  ]);
  await expect(down).toBeFocused();
  await expect(announcement(page)).toHaveText(
    'Lekcja pierwsza: pozycja 1 z 2 w module Moduł 2 · Praktyka',
  );
  await page.getByRole('button', { name: 'Przenieś wyżej: Lekcja pierwsza' }).focus();
  await page.keyboard.press('Space');
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([
    /Lekcja druga/,
    /Lekcja pierwsza/,
  ]);
  const moduleDown = page.getByRole('button', { name: 'Przenieś niżej: Moduł 1 · Fundamenty' });
  await moduleDown.focus();
  await page.keyboard.press('Enter');
  await expect(moduleTitles(page)).toHaveText(['Moduł 2 · Praktyka', 'Moduł 1 · Fundamenty']);
  // At the end, ↓ is off; the focus moves to ↑ of the same module.
  await expect(moduleDown).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Przenieś wyżej: Moduł 1 · Fundamenty' }),
  ).toBeFocused();
  await expect(announcement(page)).toHaveText('Moduł 1 · Fundamenty: pozycja 2 z 2');
  await orderSaved(page);
  await page.reload();
  await expect(moduleTitles(page)).toHaveText(['Moduł 2 · Praktyka', 'Moduł 1 · Fundamenty']);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([
    /Lekcja druga/,
    /Lekcja pierwsza/,
  ]);

  // Dragging: a lesson to another module, then a module above the other.
  const third = lessonRows(page, 'Moduł 2 · Praktyka').filter({ hasText: 'Lekcja trzecia' });
  await hydrated(page.getByRole('button', { name: '+ Moduł' }));
  await drag(
    page,
    dragHandle(third),
    lessonRows(page, 'Moduł 1 · Fundamenty').filter({ hasText: 'Lekcja druga' }),
  );
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveCount(0);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveText([
    /Lekcja trzecia|Lekcja druga/,
    /Lekcja trzecia|Lekcja druga/,
    /Lekcja pierwsza/,
  ]);
  await drag(
    page,
    moduleSection(page, 'Moduł 1 · Fundamenty').locator('[data-drag-handle]').first(),
    moduleSection(page, 'Moduł 2 · Praktyka').getByRole('heading'),
  );
  await expect(moduleTitles(page)).toHaveText(['Moduł 1 · Fundamenty', 'Moduł 2 · Praktyka']);
  await orderSaved(page);
  await page.reload();
  await expect(moduleTitles(page)).toHaveText(['Moduł 1 · Fundamenty', 'Moduł 2 · Praktyka']);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveCount(3);
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveCount(0);

  // Dropped below the last lesson of another module, a lesson stays there: what is shown is what is saved.
  await addLesson(page, 'Moduł 2 · Praktyka', 'Lekcja czwarta');
  await drag(
    page,
    dragHandle(lessonRows(page, 'Moduł 1 · Fundamenty').filter({ hasText: 'Lekcja pierwsza' })),
    lessonRows(page, 'Moduł 2 · Praktyka').filter({ hasText: 'Lekcja czwarta' }),
    { below: true },
  );
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveText([
    /Lekcja czwarta/,
    /Lekcja pierwsza/,
  ]);
  await expect(announcement(page)).toHaveText(
    'Lekcja pierwsza: pozycja 2 z 2 w module Moduł 2 · Praktyka',
  );
  await orderSaved(page);
  await page.reload();
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveText([
    /Lekcja czwarta/,
    /Lekcja pierwsza/,
  ]);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveCount(2);

  // "Zapisz moduł" only saves: a deletion chosen and then folded away is dropped.
  await page.getByRole('button', { name: 'Edytuj moduł Moduł 2 · Praktyka' }).click();
  const second = page.getByRole('dialog', { name: 'Edytuj moduł' });
  const deletion = second.locator('summary');
  await deletion.click();
  await expect(
    second.getByRole('radiogroup', { name: 'Co z 2 lekcjami tego modułu?' }),
  ).toBeVisible();
  const keep = second.getByRole('radio', { name: /^Nie usuwaj/ });
  await expect(keep).toBeChecked();
  await second.getByRole('radio', { name: /^Usuń razem/ }).click();
  // Folding the section away takes the choice back.
  await deletion.click();
  await deletion.click();
  await expect(keep).toBeChecked();
  await second.getByRole('radio', { name: /^Usuń razem/ }).click();
  await deletion.click();
  await second.getByRole('textbox', { name: 'Opis (opcjonalnie)' }).fill('Ćwiczenia w parach');
  await second.getByRole('button', { name: 'Zapisz moduł' }).click();
  await expect(second).toHaveCount(0);
  await expect(snackbar(page, 'Zapisano moduł.')).toBeVisible();
  await expect(lessonRows(page, 'Moduł 2 · Praktyka')).toHaveCount(2);
  await page.getByRole('button', { name: 'Edytuj moduł Moduł 2 · Praktyka' }).click();
  await deletion.click();

  // Deleting is its own button; moving the lessons needs a target, and they go to the end of it.
  const remove = second.getByRole('button', { name: 'Usuń moduł', exact: true });
  await expect(remove).toHaveCount(0);
  await second.getByRole('radio', { name: /^Przenieś/ }).click();
  await remove.click();
  const target = second.getByRole('combobox', { name: 'Przenieś do' });
  await expect(target).toHaveAccessibleDescription('Wybierz moduł docelowy.');
  await expect(target).toBeFocused();
  await target.selectOption({ label: 'Moduł 1 · Fundamenty' });
  await expectAccessible(page, 'deleting a module');
  await remove.click();
  await expect(second).toHaveCount(0);
  await expect(snackbar(page, 'Usunięto moduł.')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Moduł' })).toBeFocused();
  await expect(moduleTitles(page)).toHaveText(['Moduł 1 · Fundamenty']);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty')).toHaveCount(4);
  await expect(lessonRows(page, 'Moduł 1 · Fundamenty').last()).toHaveText(/Lekcja pierwsza/);

  // A module without lessons is deleted by its button alone.
  await addModule(page, 'Moduł 3 · Pusty');
  await page.getByRole('button', { name: 'Edytuj moduł Moduł 3 · Pusty' }).click();
  const empty = page.getByRole('dialog', { name: 'Edytuj moduł' });
  await empty.locator('summary').click();
  await expect(empty.getByRole('radio')).toHaveCount(0);
  await empty.getByRole('button', { name: 'Usuń moduł', exact: true }).click();
  await expect(empty).toHaveCount(0);
  await expect(moduleTitles(page)).toHaveText(['Moduł 1 · Fundamenty']);

  // Deleting a module with its lessons needs its exact name.
  await page.getByRole('button', { name: 'Edytuj moduł Moduł 1 · Fundamenty' }).click();
  const first = page.getByRole('dialog', { name: 'Edytuj moduł' });
  await first.locator('summary').click();
  await first.getByRole('radio', { name: /^Usuń razem/ }).click();
  const confirmName = first.getByRole('textbox', { name: 'Wpisz nazwę modułu, aby potwierdzić' });
  await confirmName.fill('Moduł 1');
  await first.getByRole('button', { name: 'Usuń moduł', exact: true }).click();
  await expect(confirmName).toHaveAccessibleDescription('Nazwa nie zgadza się z nazwą modułu.');
  await expect(confirmName).toBeFocused();
  // Enter in the deletion's fields presses its own button, not "Zapisz moduł".
  await confirmName.fill('Moduł 1 · Fundamenty');
  await confirmName.press('Enter');
  await expect(first).toHaveCount(0);
  await expect(snackbar(page, 'Usunięto moduł.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Dodaj pierwszy moduł' })).toBeVisible();
  await expect(page.getByText(/· 0 modułów · 0 lekcji$/)).toBeVisible();
});

test('the lesson editor: title, kind and completion, a dated release, free preview and deleting', async ({
  page,
}) => {
  const course = `Lekcje ${run}`;
  await newCourse(page, course, `lekcje-${run}`);
  await addModule(page, 'Moduł 1 · Start');
  await addLesson(page, 'Moduł 1 · Start', 'Jak mówić o swoich sukcesach');
  await lessonList(page, 'Moduł 1 · Start')
    .getByRole('link', { name: /Jak mówić o swoich sukcesach/ })
    .click();

  await expect(page).toHaveURL(/\/lessons\/[0-9a-f-]{36}$/);
  const editor = page.getByRole('dialog');
  await expect(editor.getByText(`${course} · Moduł 1 · Start · Lekcja`)).toBeVisible();
  const save = editor.getByRole('button', { name: 'Zapisz lekcję' });
  await hydrated(save);
  const title = editor.getByRole('textbox', { name: 'Tytuł lekcji' });
  await title.fill('');
  await save.click();
  await expect(title).toHaveAccessibleDescription('To pole jest wymagane.');
  await expect(title).toBeFocused();
  await title.fill('Jak mówić o sukcesach');

  // The ways of completing follow the kind; a kind without video drops "watching".
  const completion = editor.getByRole('combobox', { name: 'Kiedy ukończona' });
  await expect(completion.getByRole('option')).toHaveText([
    'Obejrzenie 90% wideo',
    'Kliknięcie „Ukończ”',
  ]);
  await expect(completion).toHaveValue('watch');
  await editor.getByRole('radio', { name: /^Tekst/ }).click();
  await expect(completion.getByRole('option')).toHaveText(['Kliknięcie „Ukończ”']);
  await expect(completion).toHaveValue('button');

  // A dated release needs a date.
  await editor.getByRole('combobox', { name: 'Kiedy dostępna' }).selectOption({
    label: 'Od konkretnej daty',
  });
  const date = editor.getByLabel('Data udostępnienia');
  await save.click();
  await expect(date).toHaveAccessibleDescription('Wybierz datę.');
  await expect(date).toBeFocused();
  await date.fill('2027-01-15');
  await editor.getByRole('checkbox', { name: 'Darmowy podgląd' }).check();
  await expect(
    editor.getByRole('checkbox', { name: 'Darmowy podgląd' }),
  ).toHaveAccessibleDescription('Lekcja widoczna na stronie sprzedażowej przed zakupem.');
  await expectAccessible(page, 'lesson editor');
  await save.click();
  await expect(editor.getByRole('status').filter({ hasText: '✓ Zapisano' })).toBeVisible();

  await page.reload();
  await expect(editor.getByRole('textbox', { name: 'Tytuł lekcji' })).toHaveValue(
    'Jak mówić o sukcesach',
  );
  await expect(editor.getByRole('radio', { name: /^Tekst/ })).toBeChecked();
  await expect(editor.getByLabel('Data udostępnienia')).toHaveValue('2027-01-15');
  await expect(editor.getByRole('checkbox', { name: 'Darmowy podgląd' })).toBeChecked();

  // Days after enrolment show on the program row.
  await editor.getByRole('combobox', { name: 'Kiedy dostępna' }).selectOption({
    label: 'X dni po zapisie',
  });
  const days = editor.getByRole('textbox', { name: 'Liczba dni po zapisie' });
  await days.fill('400');
  await editor.getByRole('button', { name: 'Zapisz lekcję' }).click();
  await expect(days).toHaveAccessibleDescription('Największa wartość to 365 dni.');
  await days.fill('7');
  await editor.getByRole('button', { name: 'Zapisz lekcję' }).click();
  await expect(editor.getByRole('status').filter({ hasText: '✓ Zapisano' })).toBeVisible();
  await editor.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(lessonRows(page, 'Moduł 1 · Start')).toHaveText([
    /Jak mówić o sukcesach.*Tekst · od 7\. dnia/,
  ]);

  // Deleting asks first and returns to the program.
  await lessonList(page, 'Moduł 1 · Start')
    .getByRole('link', { name: /Jak mówić o sukcesach/ })
    .click();
  await hydrated(page.getByRole('button', { name: 'Zapisz lekcję' }));
  await page.getByRole('button', { name: 'Usuń lekcję' }).click();
  const confirm = page.getByRole('dialog', { name: 'Usunąć lekcję?' });
  await expect(confirm).toContainText('Lekcja „Jak mówić o sukcesach” zniknie z programu kursu.');
  await confirm.getByRole('button', { name: 'Usuń lekcję' }).click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(snackbar(page, 'Usunięto lekcję.')).toBeVisible();
  await expect(lessonRows(page, 'Moduł 1 · Start')).toHaveCount(0);
});

test('settings: the address and the visibility', async ({ page }) => {
  const taken = `zajety-${run}`;
  await newCourse(page, `Zajęty adres ${run}`, taken);
  await newCourse(page, `Ustawienia ${run}`, `ustawienia-${run}`);
  await page
    .getByRole('navigation', { name: 'Sekcje kursu' })
    .getByRole('link', { name: 'Ustawienia' })
    .click();

  await expect(page).toHaveURL(/\/settings$/);
  await expect(
    page
      .getByRole('navigation', { name: 'Sekcje kursu' })
      .getByRole('link', { name: 'Ustawienia' }),
  ).toHaveAttribute('aria-current', 'page');
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  const address = page.getByRole('textbox', { name: 'Adres kursu' });
  await expect(address).toHaveValue(`ustawienia-${run}`);
  await address.fill('Pewność siebie');
  await save.click();
  await expect(address).toHaveAccessibleDescription(
    'Tylko małe litery, cyfry i pojedyncze myślniki, np. pewnosc-siebie.',
  );
  await expect(address).toBeFocused();
  await address.fill(taken);
  await save.click();
  await expect(address).toHaveAccessibleDescription('Ten adres ma już inny kurs.');
  await address.fill(`nowy-adres-${run}`);
  await expect(address).toHaveAccessibleDescription(
    new RegExp(`/courses/nowy-adres-${run} · małe litery, cyfry, myślniki$`),
  );
  await page.getByRole('radio', { name: /^Ukryty/ }).click();
  await expectAccessible(page, 'course settings');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();

  await page.reload();
  await expect(address).toHaveValue(`nowy-adres-${run}`);
  await expect(page.getByRole('radio', { name: /^Ukryty/ })).toBeChecked();
  // "Anuluj" brings back what is saved.
  await address.fill('inny-adres');
  await page.getByRole('button', { name: 'Anuluj' }).click();
  await expect(address).toHaveValue(`nowy-adres-${run}`);
});

test('publishing needs a lesson and shows in the list', async ({ page }) => {
  const title = `Publikacja ${run}`;
  await newCourse(page, title, `publikacja-${run}`);
  const publish = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publish);
  await publish.click();
  await expect(alertBox(page)).toHaveText(
    'Nie można opublikować kursu bez lekcji. Dodaj co najmniej jedną lekcję i spróbuj ponownie.',
  );

  await addModule(page, 'Moduł 1 · Pierwszy');
  await addLesson(page, 'Moduł 1 · Pierwszy', 'Pierwsza lekcja');
  await page.getByRole('button', { name: 'Opublikuj' }).click();
  await expect(snackbar(page, 'Kurs jest opublikowany.')).toBeVisible();
  await expect(page.getByText(/^Kurs online · opublikowany · 1 moduł · 1 lekcja$/)).toBeVisible();
  await expect(alertBox(page)).toHaveCount(0);

  await page.goto(`/admin/products?type=courses&q=${encodeURIComponent(title)}`);
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('Opublikowany');
  await expect(row).toContainText('1 lekcja');

  await row.getByRole('link', { name: title }).click();
  await page.getByRole('button', { name: 'Cofnij publikację' }).click();
  await expect(snackbar(page, 'Kurs wrócił do szkiców.')).toBeVisible();
  await expect(page.getByText(/^Kurs online · szkic · /)).toBeVisible();
});

test('the list: search without diacritics, no results and pages', async ({ page }) => {
  // One more course than a page holds (20 rows, ADR 0035). Numbers are padded so the names sort as numbers.
  test.setTimeout(120_000);
  const numbers = Array.from({ length: 21 }, (_, index) => String(index + 1).padStart(2, '0'));
  for (const n of numbers) {
    await newCourse(page, `Strony ${run} ${n}`, `strony-${run}-${n}`);
  }
  await newCourse(page, `Łagodny start ${run}`, `lagodny-${run}`);
  // The course list is the courses' tab of the panel "Produkty" (D4); its old address leads there.
  await page.goto('/admin/courses');
  await expect(page).toHaveURL(/\/admin\/products\?type=courses$/);
  await expect(page).toHaveTitle('Produkty · OpenEduro');
  await expect(heading(page)).toHaveText('Produkty');
  await expect(page.getByRole('button', { name: /^Kursy \(\d+\)$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const search = page.getByRole('searchbox', { name: 'Szukaj produktu…' });
  await hydrated(search);

  await search.fill(`strony ${run}`);
  await expect(page).toHaveURL(new RegExp(`q=strony`));
  const rows = page
    .getByRole('main')
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader') });
  const pagination = page.getByRole('navigation', { name: 'Paginacja' });
  await expect(rows).toHaveText(numbers.slice(0, 20).map((n) => new RegExp(`Strony ${run} ${n}`)));
  await expect(rows.first()).toContainText('Szkic');
  await expect(rows.first()).toContainText('0 lekcji');
  await expect(pagination).toContainText('1–20 z 21');
  await pagination.getByRole('button', { name: 'Następna strona' }).click();
  await expect(rows).toHaveText([new RegExp(`Strony ${run} 21`)]);
  await expect(pagination).toContainText('21–21 z 21');
  await expect(pagination.getByRole('button', { name: 'Strona 2' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expectAccessible(page, 'course list');

  // Case and Polish letters do not matter.
  await search.fill(`LAGODNY START ${run}`);
  await expect(rows).toHaveText([new RegExp(`Łagodny start ${run}`)]);

  await search.fill(`brak-${run}`);
  await expect(rows).toHaveCount(0);
  const main = page.getByRole('main');
  await expect(main.getByText(`Brak wyników dla „brak-${run}”`).first()).toBeVisible();
  await expect(main.getByText('Sprawdź pisownię albo wyszukaj po innym polu.')).toBeVisible();
  await expectAccessible(page, 'course list without results');
  await page.getByRole('button', { name: 'Wyczyść wyszukiwanie' }).click();
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await expect(page).toHaveURL(/\/admin\/products\?type=courses$/);
  await expect(rows.first()).toBeVisible();

  await search.fill(`łagodny start ${run}`);
  await rows
    .filter({ hasText: `Łagodny start ${run}` })
    .getByRole('link')
    .click();
  await expect(page).toHaveURL(COURSE_URL);
  await expect(heading(page)).toHaveText(`Łagodny start ${run}`);
});

test('the panel search, the dashboard and the data export include courses', async ({ page }) => {
  const title = `Wyszukiwany kurs ${run}`;
  const id = await newCourse(page, title, `wyszukiwany-${run}`);

  const topbar = page.getByRole('search').getByRole('searchbox', { name: 'Szukaj' });
  await topbar.fill(`wyszukiwany kurs ${run}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/search\?q=/);
  const results = page.getByRole('region', { name: 'Kursy' });
  await expect(results.getByRole('link', { name: title })).toHaveAttribute(
    'href',
    `/admin/courses/${id}`,
  );
  await expectAccessible(page, 'search with results');
  await results.getByRole('link', { name: title }).click();
  await expect(heading(page)).toHaveText(title);

  await page.goto('/admin');
  const courses = page.getByRole('region', { name: 'Twoje kursy' });
  await expect(courses.getByRole('link', { name: /^Wszystkie \(\d+\)$/ })).toHaveAttribute(
    'href',
    '/admin/courses',
  );
  await expect(courses.getByRole('list').getByRole('link').first()).toHaveAttribute(
    'href',
    /^\/admin\/courses\/[0-9a-f-]{36}$/,
  );
  // The first course is made, so its setup task is done (and the whole list is gone once the demo platform has done
  // every task, e.g. after the invoicing spec connected a service).
  await expect(page.getByRole('link', { name: /Utwórz pierwszy kurs/ })).toHaveCount(0);
  await expectAccessible(page, 'dashboard with courses');

  await page.goto('/admin/settings/data');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz dane (JSON)' }).click();
  const download = await downloading;
  const exported = JSON.parse(await readFile((await download.path()) ?? '', 'utf8')) as {
    platform: { courses: { id: string; title: string; slug: string }[] };
  };
  expect(exported.platform.courses).toContainEqual(
    expect.objectContaining({ id, title, slug: `wyszukiwany-${run}` }),
  );
});

test('a course gets a cover and a formatted long description in its settings (ADR 0035)', async ({
  page,
}) => {
  const id = await newCourse(page, `Prezentacja ${run}`, `prezentacja-${run}`);
  await page.goto(`/admin/courses/${id}/settings`);
  const presentation = page.getByRole('region', { name: 'Prezentacja' });
  const save = presentation.getByRole('button', { name: 'Zapisz opis' });
  await hydrated(save);
  const editor = presentation.getByRole('textbox', { name: 'Długi opis' });
  await editor.click();
  await presentation.getByRole('button', { name: 'Lista punktowana' }).click();
  await page.keyboard.type('Moduł pierwszy');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Zapisano opis kursu.' })).toBeVisible();
  await chooseFiles(page, presentation.getByRole('button', { name: 'Wybierz okładkę' }), {
    name: 'okladka.png',
    mimeType: 'image/png',
    buffer: pngImage(40, 30),
  });
  await expect(
    presentation.getByRole('status').filter({ hasText: 'Dodano okładkę.' }),
  ).toBeVisible();
  await expectAccessible(page, 'CourseSettings · Prezentacja');

  await page.reload();
  await expect(editor.getByRole('listitem')).toHaveText('Moduł pierwszy');
  await expect(presentation.getByRole('button', { name: 'Zmień okładkę' })).toBeVisible();
});
