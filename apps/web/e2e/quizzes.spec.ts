import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  TOMASZ,
  addModule,
  addStudent,
  demoStudentArea,
  emailWithSubject,
  expectAccessible,
  hydrated,
  lessonList,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
  signInWithLink,
} from './support';

// PLAN Phase 5, quizzes (ADR 0055), on the demo platform: the editor (mockup QuizEditor), a quiz in the student area
// (mockup StudentQuiz), grading open answers (mockup Grading) and the email after it (mockup EmailGraded). Time
// limits running out are covered by the module's tests; here the clock is only shown. The e2e database is reused
// between runs, so every course and student is this run's own.
test.use({ locale: 'pl-PL' });
// Each test is a journey through the panel and a student's browser.
test.describe.configure({ timeout: 120_000 });

const run = randomUUID().slice(0, 8);
const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;
const EDITOR_URL = /\/lessons\/[0-9a-f-]{36}$/;

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

/** Adds a quiz to a module; the page ends in its editor. */
async function addQuiz(page: Page, moduleTitle: string, title: string): Promise<void> {
  const add = page.getByRole('button', { name: `Dodaj lekcję do modułu ${moduleTitle}` });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa lekcja' });
  await dialog.getByRole('textbox', { name: 'Tytuł lekcji' }).fill(title);
  await dialog.getByRole('radio', { name: 'Quiz' }).click();
  await dialog.getByRole('button', { name: 'Dodaj lekcję' }).click();
  await expect(page).toHaveURL(EDITOR_URL);
  await hydrated(page.getByRole('button', { name: 'Zapisz quiz' }));
}

const editorOf = (page: Page) => page.getByRole('dialog');
const questionList = (page: Page) => page.getByRole('list', { name: 'Pytania quizu' });

async function addQuestion(page: Page, text: string): Promise<void> {
  await editorOf(page).getByRole('button', { name: '+ Dodaj pytanie' }).first().click();
  const field = editorOf(page).getByRole('textbox', { name: 'Treść pytania' });
  await expect(field).toBeFocused();
  await field.fill(text);
}

async function addSingle(page: Page, text: string, right: string, wrong: string): Promise<void> {
  await addQuestion(page, text);
  const editor = editorOf(page);
  await editor.getByRole('textbox', { name: 'Odpowiedź A' }).fill(right);
  await editor.getByRole('textbox', { name: 'Odpowiedź B' }).fill(wrong);
  await editor.getByRole('radio', { name: 'Poprawna odpowiedź A' }).check();
}

async function saveQuiz(page: Page): Promise<void> {
  await editorOf(page).getByRole('button', { name: 'Zapisz quiz' }).click();
  await expect(editorOf(page).getByRole('status').getByText('✓ Zapisano')).toBeVisible();
}

async function closeEditor(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  await expect(page).toHaveURL(COURSE_URL);
}

const setting = (page: Page, name: string): Locator =>
  editorOf(page).getByRole('textbox', { name });

const question = (page: Page, text: string): Locator =>
  page.getByRole('group', { name: new RegExp(text) });

/** The result's heading, which takes the focus once the answers are sent. */
async function expectResult(learner: Page, text: string): Promise<void> {
  const result = learner.getByRole('heading', { level: 2, name: text });
  await expect(result).toBeVisible();
  await expect(result).toBeFocused();
}

test('the editor: errors, order, preview, leaving, and an empty quiz keeps the course unpublished', async ({
  page,
}) => {
  await newCourse(page, `Kurs z quizem ${run}`, `kurs-z-quizem-${run}`);
  await addModule(page, 'Podstawy');
  await addQuiz(page, 'Podstawy', 'Sprawdzian');
  const editor = editorOf(page);
  await expect(editor.getByText('Dodaj pierwsze pytanie')).toBeVisible();
  await expectAccessible(page, 'empty quiz editor');
  await editor.getByRole('button', { name: 'Zapisz quiz' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Dodaj co najmniej jedno pytanie.');
  await closeEditor(page);

  // The course cannot be published until the quiz asks something; the alert leads to it.
  const publish = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publish);
  await publish.click();
  const refused = page.getByRole('main').getByRole('alert');
  await expect(refused).toContainText('Sprawdzian');
  await refused.getByRole('link', { name: 'Sprawdzian' }).click();
  await expect(page).toHaveURL(EDITOR_URL);
  await hydrated(editor.getByRole('button', { name: 'Zapisz quiz' }));

  // Errors stand at their fields, and the first one takes the focus.
  await editor.getByRole('button', { name: '+ Dodaj pytanie' }).first().click();
  await setting(page, 'Próg zaliczenia').fill('120');
  await editor.getByRole('button', { name: 'Zapisz quiz' }).click();
  await expect(editor.getByRole('textbox', { name: 'Treść pytania' })).toBeFocused();
  await expect(editor.getByText('Pytanie musi mieć co najmniej 2 odpowiedzi.')).toHaveCount(2);
  await expect(setting(page, 'Próg zaliczenia')).toHaveAttribute('aria-invalid', 'true');
  await expect(questionList(page).getByText('do poprawy')).toBeVisible();
  await expectAccessible(page, 'quiz editor with errors');

  await setting(page, 'Próg zaliczenia').fill('50');
  await editor.getByRole('textbox', { name: 'Treść pytania' }).fill('Od czego zaczynasz rozmowę?');
  await editor.getByRole('textbox', { name: 'Odpowiedź A' }).fill('Od pytania');
  await editor.getByRole('textbox', { name: 'Odpowiedź B' }).fill('Od oferty');
  await editor.getByRole('radio', { name: 'Poprawna odpowiedź A' }).check();
  await addQuestion(page, 'Klient zawsze ma rację.');
  await editor.getByRole('combobox', { name: 'Typ pytania' }).selectOption('boolean');
  await editor.getByRole('radio', { name: 'Fałsz' }).click();
  await editor
    .getByRole('textbox', { name: 'Wyjaśnienie po odpowiedzi' })
    .fill('Masz prawo odmówić.');

  // ↑ ↓ move a question without dragging; the button keeps the focus.
  await questionList(page)
    .getByRole('listitem')
    .last()
    .getByRole('button', { name: /wyżej|w górę/i })
    .click();
  await expect(questionList(page).getByRole('listitem')).toHaveText([
    /1\. Klient zawsze ma rację\./,
    /2\. Od czego zaczynasz rozmowę\?/,
  ]);

  // Leaving with changes asks first.
  await page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  const leave = page.getByRole('dialog', { name: 'Wyjść bez zapisywania?' });
  await leave.getByRole('button', { name: 'Zostań' }).click();
  await saveQuiz(page);
  await expectAccessible(page, 'quiz editor');

  // The preview is the student's quiz with its result; nothing is saved.
  await editor.getByRole('button', { name: 'Podgląd jako kursant' }).click();
  await editor.getByRole('button', { name: 'Sprawdź wynik' }).click();
  await expect(editor.getByText('Wybierz odpowiedź.')).toHaveCount(2);
  await question(page, 'Klient zawsze').getByRole('radio', { name: 'Fałsz' }).click();
  await question(page, 'Od czego').getByRole('radio', { name: 'Od oferty' }).click();
  await editor.getByRole('button', { name: 'Sprawdź wynik' }).click();
  await expectResult(page, 'Zaliczone: 50%');
  await expect(editor.getByText('Masz prawo odmówić.')).toBeVisible();
  await expectAccessible(page, 'quiz preview');
  await editor.getByRole('button', { name: 'Wróć do edycji' }).click();
  await closeEditor(page);
  await expect(
    lessonList(page, 'Podstawy').getByRole('listitem').filter({ hasText: 'Sprawdzian' }),
  ).toContainText('2 pytania');
  await publishCourse(page);
});

test('a student fails, sees no correct answers, uses every attempt, and gets one more', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z podejściami ${run}`;
  const slug = `podejscia-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Podstawy');
  await addQuiz(page, 'Podstawy', 'Test wiedzy');
  await addSingle(page, 'Stolica Polski?', 'Warszawa', 'Kraków');
  await addSingle(page, 'Najdłuższa rzeka Polski?', 'Wisła', 'Odra');
  await setting(page, 'Próg zaliczenia').fill('100');
  await setting(page, 'Limit czasu').fill('10');
  await setting(page, 'Liczba podejść').fill('1');
  await saveQuiz(page);
  await closeEditor(page);
  await publishCourse(page);
  const student = newStudent(run, 'zdajacy');
  await addStudent(page, courseId, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL, { viewport: { width: 390, height: 844 } });
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/courses/${slug}`);
  await learner
    .getByRole('main')
    .getByRole('link', { name: /Test wiedzy/ })
    .first()
    .click();
  await expect(learner.getByRole('list', { name: 'Zasady quizu' })).toContainText(
    'Próg zaliczenia: 100%',
  );
  await expectAccessible(learner, 'quiz before its start');
  const start = learner.getByRole('button', { name: 'Rozpocznij quiz' });
  await hydrated(start);
  await start.click();
  await expect(learner.getByRole('heading', { level: 2, name: 'Podejście 1' })).toBeFocused();
  await expect(learner.getByRole('timer')).toContainText(/Pozostało (10:00|0?9:\d\d)/);

  // The page the browser got does not hold the answers' key.
  expect(await learner.content()).not.toContain('"correct"');

  await learner.getByRole('button', { name: 'Wyślij odpowiedzi' }).click();
  await expect(learner.getByText('Wybierz odpowiedź.')).toHaveCount(2);
  // The whole page at once: scrolled, the phone's bottom bar covers a part of whatever is under it.
  await learner.setViewportSize({ width: 390, height: 2000 });
  await expectAccessible(learner, 'running quiz with errors');
  await learner.setViewportSize({ width: 390, height: 844 });
  await question(learner, 'Stolica').getByRole('radio', { name: 'Warszawa' }).click();
  await expect(learner.getByText('Odpowiedzi zapisane')).toBeVisible();

  // Saved as they go: the answer is there after a reload.
  await learner.reload();
  await expect(question(learner, 'Stolica').getByRole('radio', { name: 'Warszawa' })).toBeChecked();
  // Going away right after an answer and coming back with Back loses nothing, though the browser keeps an old copy.
  const wisla = question(learner, 'rzeka').getByRole('radio', { name: 'Wisła' });
  await hydrated(wisla);
  const lastSave = learner.waitForResponse(`${area}/learn/api/quiz-answers`);
  await wisla.click();
  await learner.getByRole('link', { name: title }).first().click();
  await expect(learner).toHaveURL(`${area}/learn/courses/${slug}`);
  expect((await lastSave).status()).toBe(204);
  await learner.goBack();
  await expect(question(learner, 'Stolica').getByRole('radio', { name: 'Warszawa' })).toBeChecked();
  await expect(question(learner, 'rzeka').getByRole('radio', { name: 'Wisła' })).toBeChecked();

  // That save takes nothing from a visitor or another student, even with the attempt's id.
  const attempt = (await lastSave).request().postData() ?? '';
  expect(attempt).toContain('"attemptId"');
  const stranger = await newBrowser(browser, baseURL);
  const steal = (origin: string) =>
    stranger.request.post(`${area}/learn/api/quiz-answers`, {
      headers: { origin, 'content-type': 'text/plain' },
      data: attempt,
    });
  expect((await steal(area)).status()).toBe(422);
  const signedIn = await stranger.request.post(`${area}/api/auth/sign-in/email`, {
    headers: { origin: area },
    data: TOMASZ,
  });
  expect(signedIn.ok()).toBe(true);
  expect((await steal(area)).status()).toBe(422);
  expect((await steal('https://example.com')).status()).toBe(403);
  await stranger.context().close();

  const send = learner.getByRole('button', { name: 'Wyślij odpowiedzi' });
  await hydrated(send);
  await question(learner, 'rzeka').getByRole('radio', { name: 'Odra' }).click();
  await send.click();
  await expectResult(learner, 'Niezaliczone: 50%');
  await expect(learner.getByText(/Nie masz już podejść/)).toBeVisible();
  // It was the last attempt, so the correct answers show.
  await expect(learner.getByText('Poprawna odpowiedź', { exact: true }).first()).toBeVisible();
  await expectAccessible(learner, 'quiz result');

  // The creator gives one more attempt.
  await page.goto(`/admin/courses/${courseId}/grading?show=all`);
  await page
    .getByRole('list', { name: 'Prace kursantów' })
    .getByRole('link', { name: new RegExp(student.name) })
    .click();
  const allow = page.getByRole('button', { name: 'Daj dodatkowe podejście' });
  await hydrated(allow);
  await allow.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Kursant ma jeszcze jedno podejście.' }),
  ).toBeVisible();
  await expect(allow).toHaveCount(0);

  await learner.reload();
  const again = learner.getByRole('button', { name: 'Spróbuj ponownie' });
  await hydrated(again);
  await again.click();
  await question(learner, 'Stolica').getByRole('radio', { name: 'Warszawa' }).click();
  await question(learner, 'rzeka').getByRole('radio', { name: 'Wisła' }).click();
  await learner.getByRole('button', { name: 'Wyślij odpowiedzi' }).click();
  await expectResult(learner, 'Zaliczone: 100%');
  await learner.goto(`${area}/learn/courses/${slug}`);
  await expect(learner.getByRole('main').getByText('100%').first()).toBeVisible();
  await learner.context().close();
});

test('an open answer waits for a grade: the to-do list, the comment and the email', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z oceną ${run}`;
  const slug = `ocena-${run}`;
  const courseId = await newCourse(page, title, slug);
  await page.goto(`/admin/courses/${courseId}/grading`);
  await expect(page.getByText('Ten kurs nie ma zadań ani quizów')).toBeVisible();
  await page.goto(`/admin/courses/${courseId}`);
  await addModule(page, 'Podstawy');
  await addQuiz(page, 'Podstawy', 'Praca z klientem');
  await addQuestion(page, 'Opisz, jak zaczynasz rozmowę.');
  await editorOf(page).getByRole('combobox', { name: 'Typ pytania' }).selectOption('open');
  await saveQuiz(page);
  await closeEditor(page);
  await publishCourse(page);
  const student = newStudent(run, 'piszacy');
  await addStudent(page, courseId, student.email);
  await page.goto(`/admin/courses/${courseId}/grading`);
  await expect(page.getByText('Nic nie czeka na ocenę')).toBeVisible();

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/courses/${slug}`);
  await learner
    .getByRole('main')
    .getByRole('link', { name: /Praca z klientem/ })
    .first()
    .click();
  const start = learner.getByRole('button', { name: 'Rozpocznij quiz' });
  await hydrated(start);
  await start.click();
  const answer = learner.getByRole('textbox', { name: /Opisz, jak zaczynasz/ });
  await answer.fill('Pytam');
  await learner.getByRole('button', { name: 'Wyślij odpowiedzi' }).click();
  await expect(answer).toBeFocused();
  await expect(answer).toHaveAttribute('aria-invalid', 'true');
  await answer.fill('Pytam, co dziś jest dla rozmówcy najważniejsze, i słucham do końca.');
  await learner.getByRole('button', { name: 'Wyślij odpowiedzi' }).click();
  await expectResult(learner, 'Czeka na ocenę');
  // No new attempt while the grade can still change the result.
  await expect(learner.getByRole('button', { name: 'Spróbuj ponownie' })).toHaveCount(0);
  await expectAccessible(learner, 'quiz waiting for a grade');

  // The dashboard leads to the waiting answer.
  await page.goto('/admin');
  await page
    .getByRole('region', { name: 'Do zrobienia' })
    .getByRole('link', { name: new RegExp(title) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/courses/${courseId}/grading`));
  await page
    .getByRole('list', { name: 'Prace kursantów' })
    .getByRole('link', { name: new RegExp(student.name) })
    .click();
  const save = page.getByRole('button', { name: 'Zapisz ocenę i powiadom' });
  await hydrated(save);
  await save.click();
  await expect(page.getByText('Wybierz ocenę.')).toBeVisible();
  await expectAccessible(page, 'grading with an error');
  await page.getByRole('radio', { name: 'Zaliczona', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Komentarz dla kursanta' })
    .fill('Bardzo dobry początek.');
  await save.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Zapisano ocenę. Kursant dostanie e-mail.' }),
  ).toBeVisible();
  await expect(page.getByText('Nic nie czeka na ocenę')).toBeVisible();

  const email = await emailWithSubject(
    request,
    student.email,
    /^Quiz „Praca z klientem”: zaliczony$/,
  );
  expect(email.text).toContain('Bardzo dobry początek.');
  await learner.goto(email.link);
  await expect(learner.getByRole('heading', { level: 2, name: 'Zaliczone: 100%' })).toBeVisible();
  await expect(learner.getByText('Bardzo dobry początek.')).toBeVisible();
  await learner.context().close();
});
