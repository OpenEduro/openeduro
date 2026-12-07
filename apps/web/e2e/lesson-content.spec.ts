import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  addLesson,
  addModule,
  addStudent,
  alertBox,
  builderPreview,
  chooseFiles,
  contentSaveState,
  demoStudentArea,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  pngImage,
  publishCourse,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN item 2.3c on the demo platform (ADR 0031): a lesson's content is written in the page builder's lesson variant,
// a full-screen editor with autosave (mockup LessonEditor, "Treść"); a course is published only once its text lessons
// have content; students see it under "O lekcji" (mockups Lesson and LessonMobile), with its images served through
// their access to the lesson. The e2e database is reused between runs, so every course and student is this run's own.
test.use({ locale: 'pl-PL' });
// Each test loads Puck's editor and a student's browser; the autosave waits for a pause in typing.
test.describe.configure({ timeout: 120_000 });

const run = randomUUID().slice(0, 8);
const CONTENT_URL = /\/admin\/courses\/[0-9a-f-]{36}\/lessons\/[0-9a-f-]{36}\/content$/;
const LESSON_EDITOR_URL = /\/admin\/courses\/[0-9a-f-]{36}\/lessons\/[0-9a-f-]{36}$/;

const announcer = (page: Page) => page.locator('[data-oe-announcer]');

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

/** Inserts a block from the list with its "+", after the selected block or at the end of the content. */
async function insert(page: Page, type: string, label: string): Promise<void> {
  await page.getByTestId(`drawer-item:${type}`).getByTitle(`Wstaw: ${label}`).click();
  await expect(page.getByRole('heading', { level: 2, name: label })).toBeVisible();
}

test('a text lesson’s content: written in its editor, required to publish, shown to its students', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z treścią ${run}`;
  const slug = `tresc-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Wprowadzenie');
  const lessonId = await addLesson(page, 'Wprowadzenie', 'Jak mówić o sukcesach', 'Tekst');
  // A video lesson needs no content of its own.
  await addLesson(page, 'Wprowadzenie', 'Film na start', 'Wideo');

  // Publishing is refused while the text lesson is empty; the refusal names it and leads to its content.
  const publish = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publish);
  await publish.click();
  // One sentence why, then each lesson once, as a link to its content.
  await expect(alertBox(page)).toContainText(
    'Nie można opublikować kursu, dopóki lekcje tekstowe nie mają treści.',
  );
  await expect(alertBox(page).getByText('Jak mówić o sukcesach')).toHaveCount(1);
  await expect(alertBox(page)).not.toContainText('Film na start');
  await expect(
    alertBox(page).getByRole('link', { name: 'Uzupełnij treść: Jak mówić o sukcesach' }),
  ).toHaveAttribute('href', `/admin/courses/${courseId}/lessons/${lessonId}/content`);
  await expectAccessible(page, 'publishing refused for an empty text lesson');

  // The lesson editor's "Treść": empty, required for a text lesson.
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  const card = page.getByRole('region', { name: 'Treść' });
  await expect(card).toContainText('Lekcja nie ma jeszcze treści.');
  await expect(card).toContainText('Lekcja tekstowa potrzebuje treści, zanim opublikujesz kurs.');
  const edit = card.getByRole('link', { name: 'Edytuj treść' });
  await expect(edit).toHaveAccessibleDescription(
    'Lekcja nie ma jeszcze treści. Lekcja tekstowa potrzebuje treści, zanim opublikujesz kurs.',
  );
  await expectAccessible(page, 'lesson editor with its content card');
  await edit.click();

  // The full-screen editor: the lesson's title on top, its own save state, no page settings.
  await expect(page).toHaveURL(CONTENT_URL);
  await expect(page).toHaveTitle('Jak mówić o sukcesach · OpenEduro');
  await expect(contentSaveState(page)).toHaveText('Zmiany zapisują się same');
  await expect(page.getByRole('textbox', { name: 'Tytuł strony (SEO)' })).toHaveCount(0);
  await hydrated(page.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek'));
  // The builder speaks of the lesson where the page builder speaks of the page.
  await expect(page.getByRole('heading', { name: 'Klasy lekcji' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'CSS lekcji' })).toBeVisible();
  await expect(page.locator('#preview-frame')).toHaveAttribute('title', 'Podgląd lekcji');

  // A heading from h2 down (the lesson's title is its h1), then a text and an image.
  await insert(page, 'Heading', 'Nagłówek');
  await expect(announcer(page)).toHaveText('Wstawiono Nagłówek na końcu lekcji.');
  // Puck names its options with their `label`.
  const levels = page.getByRole('combobox', { name: 'Poziom nagłówka' }).locator('option');
  await expect
    .poll(() =>
      levels.evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).label)),
    )
    .toEqual([
      'Nagłówek 2 (H2)',
      'Nagłówek 3 (H3)',
      'Nagłówek 4 (H4)',
      'Nagłówek 5 (H5)',
      'Nagłówek 6 (H6)',
    ]);
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill('Trzy zdania o Twoim sukcesie');
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveText(
    'Trzy zdania o Twoim sukcesie',
  );
  // Smaller than the lesson's title, as its students get it.
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveCSS(
    'font-size',
    '20px',
  );

  await insert(page, 'Text', 'Tekst');
  await expect(announcer(page)).toHaveText('Wstawiono Tekst za: Nagłówek.');
  const text = builderPreview(page).locator('.oe-text .ProseMirror');
  await text.click();
  await expect(text).toBeFocused();
  await page.keyboard.type('Zamień „zrobiłam dużo” w konkretny wynik.');

  await insert(page, 'Image', 'Obraz');
  await chooseFiles(page, page.getByRole('button', { name: 'Wybierz: Obraz' }), {
    name: 'plan-lekcji.png',
    mimeType: 'image/png',
    buffer: pngImage(640, 360),
  });
  await expect(announcer(page)).toHaveText('Wgrano obraz.');
  await expect(page.getByText('640 × 360 px').filter({ visible: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Tekst alternatywny' }).fill('Plan lekcji na tablicy');
  await expect(contentSaveState(page)).toHaveText(/^Zapisano/);
  // The editor shows the lesson's image through /learn/media, as its students get it.
  const draftImage = builderPreview(page).getByRole('img', { name: 'Plan lekcji na tablicy' });
  await expect(draftImage).toHaveAttribute(
    'src',
    new RegExp(`^/learn/media/${lessonId}/[0-9a-f-]{36}$`),
  );
  await expect
    .poll(() => draftImage.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(640);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);

  // Saved: loaded again, the content is there; X goes back to the lesson editor, which shows when it was saved.
  await page.reload();
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveText(
    'Trzy zdania o Twoim sukcesie',
  );
  await expect(contentSaveState(page)).toHaveText(/^Zapisano/);
  const close = page.getByRole('button', { name: 'Zamknij i wróć: Lekcja' });
  await hydrated(close);
  await close.click();
  await expect(page).toHaveURL(LESSON_EDITOR_URL);
  await expect(card).toContainText(/Treść zapisana \d/);

  // Now the course is published.
  await page.goto(`/admin/courses/${courseId}`);
  await publishCourse(page);
  const student = newStudent(run, 'tresc');
  await addStudent(page, courseId, student.email);

  // The student sees "O lekcji" under the lesson's title and actions, with its image.
  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/courses/${slug}/lessons/${lessonId}`);
  await expect(learner.getByRole('heading', { level: 1 })).toHaveText('Jak mówić o sukcesach');
  await expect(learner.getByRole('main')).toHaveCount(1);
  const about = learner.getByRole('region', { name: 'O lekcji' });
  await expect(about.getByRole('heading', { level: 2 })).toHaveText([
    'O lekcji',
    'Trzy zdania o Twoim sukcesie',
  ]);
  await expect(about).toContainText('Zamień „zrobiłam dużo” w konkretny wynik.');
  const image = about.getByRole('img', { name: 'Plan lekcji na tablicy' });
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(640);
  // The content paints only inside its own box, under the student area's header, with room for focus rings at its
  // edge; its headings are smaller than the lesson's title.
  const box = about.locator('.oe-lesson-content');
  await expect(box).toHaveCSS('contain', 'paint');
  await expect(box).toHaveCSS('padding-left', '4px');
  await expect(learner.getByRole('banner')).toHaveCSS('z-index', '1');
  await expect(learner.getByRole('heading', { level: 1 })).toHaveCSS('font-size', '24px');
  await expect(about.getByRole('heading', { name: 'Trzy zdania o Twoim sukcesie' })).toHaveCSS(
    'font-size',
    '20px',
  );
  await expectAccessible(learner, 'lesson with its content');

  // The image's address sends the student on to a short-lived link; anyone else gets nothing.
  const src = (await image.getAttribute('src')) ?? '';
  expect(src).toMatch(new RegExp(`^/learn/media/${lessonId}/[0-9a-f-]{36}$`));
  const own = await learner.request.get(`${area}${src}`, { maxRedirects: 0 });
  expect(own.status()).toBe(302);
  expect(own.headers()['cache-control']).toBe('private, no-store');
  const visitor = await browser.newContext({ locale: 'pl-PL' });
  expect((await visitor.request.get(`${area}${src}`, { maxRedirects: 0 })).status()).toBe(404);
  expect(
    (await visitor.request.get(`${area}/learn/media/${lessonId}/${randomUUID()}`)).status(),
  ).toBe(404);
  await visitor.close();

  // The video lesson has no content: no "O lekcji".
  await learner.getByRole('link', { name: 'Następna ›' }).click();
  await expect(learner.getByRole('heading', { level: 1 })).toHaveText('Film na start');
  await expect(learner.getByRole('region', { name: 'O lekcji' })).toHaveCount(0);
  await learner.context().close();
});

test('stops saving when the content changed in another tab, and loads it again', async ({
  page,
}) => {
  const courseId = await newCourse(page, `Dwie karty ${run}`, `dwie-karty-${run}`);
  await addModule(page, 'Moduł');
  const lessonId = await addLesson(page, 'Moduł', 'Lekcja w dwóch kartach', 'Tekst');
  const url = `/admin/courses/${courseId}/lessons/${lessonId}/content`;
  await page.goto(url);
  const other = await page.context().newPage();
  await other.goto(url);
  for (const tab of [page, other]) {
    await hydrated(tab.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek'));
  }

  await insert(page, 'Heading', 'Nagłówek');
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill('Z pierwszej karty');
  await expect(contentSaveState(page)).toHaveText(/^Zapisano/);

  await insert(other, 'Heading', 'Nagłówek');
  await other
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill('Z drugiej karty');
  const conflict = other.getByRole('dialog', { name: 'Treść lekcji zmieniła się w innym miejscu' });
  await expect(conflict).toContainText('Lekcja zmieniła się w innym miejscu (np. w innej karcie).');
  // The focus starts on "Wczytaj ponownie"; every way out of the dialog, Escape too, loads the content again.
  await expect(conflict.getByRole('button', { name: 'Wczytaj ponownie' }).first()).toBeFocused();
  await other.keyboard.press('Escape');
  await expect(builderPreview(other).getByRole('heading', { level: 2 })).toHaveText(
    'Z pierwszej karty',
  );
  await expect(conflict).toHaveCount(0);
});

test('asks before leaving a change it cannot save, and leaves without it', async ({ page }) => {
  const courseId = await newCourse(page, `Odmowa ${run}`, `odmowa-${run}`);
  await addModule(page, 'Moduł');
  const lessonId = await addLesson(page, 'Moduł', 'Lekcja z odmową', 'Tekst');
  const url = `/admin/courses/${courseId}/lessons/${lessonId}/content`;
  await page.goto(url);
  await hydrated(page.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek'));
  await insert(page, 'Heading', 'Nagłówek');
  const text = page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' });
  await text.fill('Zapisany nagłówek');
  await expect(contentSaveState(page)).toHaveText(/^Zapisano/);
  // Screen readers hear that it saved, once, without the time ticking on screen.
  await expect(announcer(page)).toHaveText('Zapisano zmiany.');

  // A heading longer than a document allows is refused, and says why.
  await text.fill('x'.repeat(2001));
  await expect(
    page.getByText(/^Tej zmiany nie da się zapisać/).and(page.locator(':not([data-oe-announcer])')),
  ).toBeVisible();

  const close = page.getByRole('button', { name: 'Zamknij i wróć: Lekcja' });
  await close.click();
  const ask = page.getByRole('dialog', { name: 'Wyjść bez zapisu?' });
  await expect(ask).toContainText('Ostatniej zmiany nie da się zapisać, więc nie trafi do lekcji.');
  const stay = ask.getByRole('button', { name: 'Zostań w edytorze' }).first();
  await expect(stay).toBeFocused();
  await stay.click();
  await expect(ask).toHaveCount(0);
  await expect(page).toHaveURL(CONTENT_URL);

  await close.click();
  await ask.getByRole('button', { name: 'Wyjdź bez zapisu' }).click();
  await expect(page).toHaveURL(LESSON_EDITOR_URL);
  // The content saved before the refused change stays.
  await page.goto(url);
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveText(
    'Zapisany nagłówek',
  );
});

test('saves a change made just before going back, without waiting for the autosave', async ({
  page,
}) => {
  const courseId = await newCourse(page, `Wstecz ${run}`, `wstecz-${run}`);
  await addModule(page, 'Moduł');
  const lessonId = await addLesson(page, 'Moduł', 'Lekcja przed powrotem', 'Tekst');
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  const edit = page
    .getByRole('region', { name: 'Treść' })
    .getByRole('link', { name: 'Edytuj treść' });
  await hydrated(edit);
  await edit.click();
  await expect(page).toHaveURL(CONTENT_URL);
  await hydrated(page.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek'));
  await insert(page, 'Heading', 'Nagłówek');
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill('Zapisany przy powrocie');

  // Back at once, inside the app: no browser warning covers it, so the editor sends the change as it goes.
  await page.goBack();
  await expect(page).toHaveURL(LESSON_EDITOR_URL);
  // The save may land a moment after the editor is gone: the lesson editor tells once it has.
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('region', { name: 'Treść' })).toContainText(/Treść zapisana \d/, {
      timeout: 1000,
    });
  }).toPass({ timeout: 15_000 });
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}/content`);
  await expect(builderPreview(page).getByRole('heading', { level: 2 })).toHaveText(
    'Zapisany przy powrocie',
  );
});

test('sizes the content’s headings below the lesson’s title, unless the creator sizes them', async ({
  page,
}) => {
  const courseId = await newCourse(page, `Nagłówki ${run}`, `naglowki-${run}`);
  await addModule(page, 'Moduł');
  const lessonId = await addLesson(page, 'Moduł', 'Lekcja z nagłówkami', 'Tekst');
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}/content`);
  await hydrated(page.getByTestId('drawer-item:Heading').getByTitle('Wstaw: Nagłówek'));
  await insert(page, 'Heading', 'Nagłówek');
  await page
    .getByRole('tabpanel', { name: 'Treść' })
    .getByRole('textbox', { name: 'Tekst' })
    .fill('Szczegół');
  await page
    .getByRole('combobox', { name: 'Poziom nagłówka' })
    .selectOption({ label: 'Nagłówek 3 (H3)' });
  const heading = builderPreview(page).getByRole('heading', { level: 3, name: 'Szczegół' });
  await expect(heading).toHaveCSS('font-size', '18px');

  // The lesson's CSS (nothing selected: a click beside the preview) sizes it as the creator wants.
  await page
    .locator('[class*="_PuckCanvas_"]')
    .first()
    .click({ position: { x: 8, y: 300 } });
  const css = page.getByRole('textbox', { name: 'CSS lekcji' });
  await css.fill('h3 { font-size: 30px }');
  await css.press('Tab');
  await expect(heading).toHaveCSS('font-size', '30px');
});
