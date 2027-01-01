import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addModule,
  addStudent,
  chooseFiles,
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

// PLAN Phase 5, assignments (ADR 0056), on the demo platform: the editor (mockup AssignmentEditor), a file, a
// recording and a text handed in from the student area (mockup StudentAssignment), grading (mockup Grading) and the
// email after it (mockup EmailGraded). Chromium plays a made-up camera and microphone. The team's email about new work
// goes out at most hourly, so the app's tests cover it. Every course and student is this run's own.
test.use({
  locale: 'pl-PL',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
});
// Each test is a journey through the panel and a student's browser.
test.describe.configure({ timeout: 120_000 });

const run = randomUUID().slice(0, 8);
const COURSE_URL = /\/admin\/courses\/[0-9a-f-]{36}$/;
const EDITOR_URL = /\/lessons\/[0-9a-f-]{36}$/;
const INSTRUCTIONS = 'Nagraj dwuminutową wypowiedź o swoim sukcesie z ostatniego kwartału.';
const PDF = {
  name: 'plan-tygodnia.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\ntrailer << >>\n%%EOF\n'),
};

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

const editorOf = (page: Page) => page.getByRole('dialog');
const saveButton = (page: Page) => editorOf(page).getByRole('button', { name: 'Zapisz zadanie' });
const setting = (page: Page, name: string): Locator =>
  editorOf(page).getByRole('textbox', { name });

/** Adds a lesson of a kind with its own editor; the page ends there. */
async function addTask(page: Page, moduleTitle: string, kind: string, title: string) {
  const add = page.getByRole('button', { name: `Dodaj lekcję do modułu ${moduleTitle}` });
  await hydrated(add);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Nowa lekcja' });
  await dialog.getByRole('textbox', { name: 'Tytuł lekcji' }).fill(title);
  await dialog.getByRole('radio', { name: kind }).click();
  await dialog.getByRole('button', { name: 'Dodaj lekcję' }).click();
  await expect(page).toHaveURL(EDITOR_URL);
}

async function addAssignment(page: Page, moduleTitle: string, title: string): Promise<void> {
  await addTask(page, moduleTitle, 'Zadanie domowe', title);
  await hydrated(saveButton(page));
}

async function saveAssignment(page: Page): Promise<void> {
  await saveButton(page).click();
  await expect(editorOf(page).getByRole('status').getByText('✓ Zapisano')).toBeVisible();
}

async function closeEditor(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  await expect(page).toHaveURL(COURSE_URL);
}

/** The work's state, whose heading takes the focus once the work is handed in. */
async function expectState(learner: Page, text: string, { focused = false } = {}): Promise<void> {
  const heading = learner.getByRole('heading', { level: 2, name: text });
  await expect(heading).toBeVisible();
  if (focused) await expect(heading).toBeFocused();
}

async function openTask(learner: Page, address: string, title: string): Promise<void> {
  await learner.goto(address);
  await learner
    .getByRole('main')
    .getByRole('link', { name: new RegExp(title) })
    .first()
    .click();
  await expect(learner.getByRole('heading', { level: 2, name: 'Polecenie' })).toBeVisible();
}

const handIn = (learner: Page) => learner.getByRole('button', { name: 'Oddaj zadanie' });

async function openWork(page: Page, studentName: string): Promise<Locator> {
  await page
    .getByRole('list', { name: 'Prace kursantów' })
    .getByRole('link', { name: new RegExp(studentName) })
    .click();
  const save = page.getByRole('button', { name: 'Zapisz ocenę i powiadom' });
  await hydrated(save);
  return save;
}

const savedGrade = (page: Page) =>
  page.getByRole('status').filter({ hasText: 'Zapisano ocenę. Kursant dostanie e-mail.' });

test('the editor: errors at their fields, leaving, and an empty assignment keeps the course unpublished', async ({
  page,
}) => {
  const courseId = await newCourse(page, `Kurs z zadaniem ${run}`, `kurs-z-zadaniem-${run}`);
  await addModule(page, 'Podstawy');
  await addAssignment(page, 'Podstawy', 'Wypowiedź');
  await expectAccessible(page, 'new assignment editor');
  await closeEditor(page);

  const publish = page.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publish);
  await publish.click();
  const refused = page.getByRole('main').getByRole('alert');
  await expect(refused).toContainText('dopóki zadania nie mają polecenia');
  await refused.getByRole('link', { name: 'Dodaj polecenie: Wypowiedź' }).click();
  await hydrated(saveButton(page));

  const editor = editorOf(page);
  await setting(page, 'Polecenie dla kursanta').fill('Za krótko');
  await setting(page, 'Próg zaliczenia').fill('20');
  for (const form of [/^Plik$/, /^Nagranie/]) {
    await editor.getByRole('checkbox', { name: form }).click();
  }
  await saveButton(page).click();
  await expect(setting(page, 'Polecenie dla kursanta')).toBeFocused();
  await expect(editor.getByText('Wybierz co najmniej jedną formę.')).toBeVisible();
  await expect(editor.getByText('Próg nie może być wyższy niż maksimum punktów.')).toBeVisible();
  // Nothing about files is asked while no file is taken.
  await expect(setting(page, 'Maks. rozmiar pliku')).toHaveCount(0);
  await expectAccessible(page, 'assignment editor with errors');

  await setting(page, 'Polecenie dla kursanta').fill(INSTRUCTIONS);
  await setting(page, 'Próg zaliczenia').fill('6');
  await editor.getByRole('checkbox', { name: 'Plik', exact: true }).click();
  await editor.getByRole('radio', { name: 'X dni od udostępnienia lekcji' }).click();
  await setting(page, 'Liczba dni na oddanie').fill('7');

  // Leaving with changes asks first.
  await page.getByRole('button', { name: 'Zamknij i wróć: Program kursu' }).click();
  const leave = page.getByRole('dialog', { name: 'Wyjść bez zapisywania?' });
  await expect(leave).toContainText('Zmiany w zadaniu przepadną.');
  await leave.getByRole('button', { name: 'Zostań' }).click();
  await saveAssignment(page);
  await page.reload();
  await expect(setting(page, 'Liczba dni na oddanie')).toHaveValue('7');
  await expectAccessible(page, 'assignment editor');
  await closeEditor(page);
  await expect(
    lessonList(page, 'Podstawy').getByRole('listitem').filter({ hasText: 'Wypowiedź' }),
  ).toContainText('Zadanie domowe');
  await publishCourse(page);

  // With a quiz beside it, "Oceny" lets the creator choose between the two.
  await addTask(page, 'Podstawy', 'Quiz', 'Sprawdzian');
  await page.goto(`/admin/courses/${courseId}/grading`);
  await expect(page.getByText('Nic nie czeka na ocenę')).toBeVisible();
  const kinds = page.getByRole('list', { name: 'Rodzaj' });
  await expect(kinds.getByRole('link', { name: 'Zadania' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await kinds.getByRole('link', { name: 'Quizy' }).click();
  await expect(page).toHaveURL(/kind=quizzes/);
  await expect(page.getByText('odpowiedzi otwarte', { exact: false })).toBeVisible();
  await expectAccessible(page, 'grading with both kinds');
});

test('a file comes back for changes, then a recording from the camera passes', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z nagraniem ${run}`;
  const slug = `nagranie-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Podstawy');
  await addAssignment(page, 'Podstawy', 'Mój sukces');
  await setting(page, 'Polecenie dla kursanta').fill(INSTRUCTIONS);
  await saveAssignment(page);
  await closeEditor(page);
  await publishCourse(page);
  const student = newStudent(run, 'nagrywajacy');
  await addStudent(page, courseId, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await openTask(learner, `${area}/learn/courses/${slug}`, 'Mój sukces');
  await expect(learner.getByText(INSTRUCTIONS)).toBeVisible();
  await expect(learner.getByRole('list', { name: 'Zasady zadania' })).toContainText(
    'Zaliczone od 6 z 10 pkt',
  );
  await expectAccessible(learner, 'assignment before any work');
  await hydrated(handIn(learner));
  await handIn(learner).click();
  await expect(learner.getByText('Dodaj plik albo odpowiedź.')).toBeVisible();
  await expectAccessible(learner, 'assignment with an error');

  const pick = learner.getByRole('button', { name: 'wybierz z dysku' });
  await chooseFiles(learner, pick, {
    name: 'arkusz.exe',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('MZ'),
  });
  await expect(learner.getByRole('alert').filter({ hasText: 'arkusz.exe' })).toContainText(
    'tego formatu nie można oddać',
  );
  await chooseFiles(learner, pick, PDF);
  const file = learner.getByRole('link', { name: /plan-tygodnia\.pdf/ });
  await expect(file).toBeVisible();
  await learner.getByRole('button', { name: 'Usuń plik plan-tygodnia.pdf' }).click();
  await expect(file).toHaveCount(0);
  await chooseFiles(learner, pick, PDF);
  await expect(file).toBeVisible();
  // The file is kept on the server: a reload does not lose it.
  await learner.reload();
  await expect(file).toBeVisible();
  await hydrated(handIn(learner));
  await learner
    .getByRole('textbox', { name: 'Wiadomość do autora kursu' })
    .fill('Nagranie dodam później.');
  await handIn(learner).click();
  await expectState(learner, 'Czeka na ocenę', { focused: true });
  await expect(handIn(learner)).toHaveCount(0);
  await expectAccessible(learner, 'assignment waiting for a grade');

  // The dashboard leads to the work; below the threshold a comment is needed.
  await page.goto('/admin');
  await page
    .getByRole('region', { name: 'Do zrobienia' })
    .getByRole('link', { name: new RegExp(title) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/courses/${courseId}/grading`));
  let save = await openWork(page, student.name);
  await expect(page.getByText('Nagranie dodam później.')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: /plan-tygodnia\.pdf/ }).click();
  expect((await download).suggestedFilename()).toBe('plan-tygodnia.pdf');
  await save.click();
  await expect(page.getByRole('textbox', { name: 'Punkty' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Punkty' }).fill('4');
  await expect(page.getByText('Do poprawy: kursant może oddać ponownie')).toBeVisible();
  await save.click();
  await expect(page.getByText('Napisz, co poprawić (min. 10 znaków).')).toBeVisible();
  await expectAccessible(page, 'grading an assignment with an error');
  await page
    .getByRole('textbox', { name: 'Komentarz dla kursanta' })
    .fill('Dodaj nagranie z liczbami.');
  await save.click();
  await expect(savedGrade(page)).toBeVisible();
  await expect(page.getByText('Nic nie czeka na ocenę')).toBeVisible();

  const returned = await emailWithSubject(
    request,
    student.email,
    /^Zadanie „Mój sukces”: do poprawy$/,
  );
  expect(returned.text).toContain('Dodaj nagranie z liczbami.');
  await learner.goto(returned.link);
  await expectState(learner, 'Do poprawy: 4/10 pkt');
  await expect(learner.getByText('Dodaj nagranie z liczbami.')).toBeVisible();

  // The made-up camera: ready, recording, played back, used.
  const camera = learner.getByRole('button', { name: 'Nagraj z kamery' });
  await hydrated(camera);
  await camera.click();
  const start = learner.getByRole('button', { name: 'Zacznij nagrywać' });
  await expect(start).toBeFocused();
  await start.click();
  const stop = learner.getByRole('button', { name: 'Zakończ nagranie' });
  await expect(stop).toBeFocused();
  await expect(learner.getByText(/0:0[2-9] z 10:00/)).toBeVisible();
  await expectAccessible(learner, 'recording');
  await stop.click();
  // A recording that was not used is not lost unseen.
  await handIn(learner).click();
  await expect(learner.getByText('Użyj nagrania albo je odrzuć.')).toBeVisible();
  await expectAccessible(learner, 'recording to review');
  const back = learner.getByRole('link', { name: 'Wróć do programu' });
  await back.click();
  const leaving = learner.getByRole('dialog', { name: 'Wyjść bez oddania pracy?' });
  await leaving.getByRole('button', { name: 'Zostań' }).click();
  await expect(leaving).toBeHidden();
  await expect(back).toBeFocused();
  await learner.getByRole('button', { name: 'Użyj tego nagrania' }).click();
  await expect(
    learner.getByRole('link', { name: /nagranie-\d{4}-\d\d-\d\d-\d{4}\.(webm|mp4)/ }),
  ).toBeVisible();
  await handIn(learner).click();
  await expectState(learner, 'Czeka na ocenę', { focused: true });
  await expect(learner.getByRole('heading', { name: 'Poprzednie podejścia' })).toBeVisible();

  await page.goto(`/admin/courses/${courseId}/grading`);
  save = await openWork(page, student.name);
  const video = page.getByLabel(/^Plik nagranie-/);
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).readyState))
    .toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: 'Poprzednie podejścia' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Punkty' }).fill('9');
  await expectAccessible(page, 'grading a recording');
  await save.click();
  await expect(savedGrade(page)).toBeVisible();

  const passed = await emailWithSubject(
    request,
    student.email,
    /^Zadanie „Mój sukces”: zaliczone$/,
  );
  await learner.goto(passed.link);
  await expectState(learner, 'Zaliczone: 9/10 pkt');
  await expect(handIn(learner)).toHaveCount(0);
  await learner.goto(`${area}/learn/courses/${slug}`);
  await expect(learner.getByRole('main').getByText('100%').first()).toBeVisible();
  await learner.context().close();
});

test('a written answer uses the only attempt, and the creator gives one more', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z tekstem ${run}`;
  const slug = `tekst-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Podstawy');
  await addAssignment(page, 'Podstawy', 'Plan rozmowy');
  const editor = editorOf(page);
  await setting(page, 'Polecenie dla kursanta').fill('Napisz plan rozmowy z nowym klientem.');
  await editor.getByRole('checkbox', { name: 'Odpowiedź tekstowa' }).click();
  await editor.getByRole('checkbox', { name: 'Plik', exact: true }).click();
  await editor.getByRole('checkbox', { name: /^Nagranie/ }).click();
  await setting(page, 'Liczba podejść').fill('1');
  await saveAssignment(page);
  await closeEditor(page);
  await publishCourse(page);
  const student = newStudent(run, 'opisujacy');
  await addStudent(page, courseId, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL, { viewport: { width: 390, height: 844 } });
  await signInWithLink(learner, request, area, student.email);
  await openTask(learner, `${area}/learn/courses/${slug}`, 'Plan rozmowy');
  await expect(learner.getByRole('button', { name: 'wybierz z dysku' })).toHaveCount(0);
  await hydrated(handIn(learner));
  await handIn(learner).click();
  const answer = learner.getByRole('textbox', { name: 'Odpowiedź tekstowa' });
  await expect(answer).toBeFocused();
  await answer.fill('Zaczynam od pytania.');
  await handIn(learner).click();
  await expectState(learner, 'Czeka na ocenę', { focused: true });

  await page.goto(`/admin/courses/${courseId}/grading`);
  const save = await openWork(page, student.name);
  await expect(page.getByText('Zaczynam od pytania.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Punkty' }).fill('2');
  await expect(page.getByText('Niezaliczone: to było ostatnie podejście')).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Komentarz dla kursanta' })
    .fill('Opisz całą rozmowę, krok po kroku.');
  await save.click();
  await expect(savedGrade(page)).toBeVisible();
  await learner.reload();
  await expectState(learner, 'Niezaliczone: 2/10 pkt');
  await expect(learner.getByText(/Nie masz już podejść/)).toBeVisible();
  await expect(handIn(learner)).toHaveCount(0);
  // The whole page at once: scrolled, the phone's bottom bar covers a part of whatever is under it.
  await learner.setViewportSize({ width: 390, height: 2000 });
  await expectAccessible(learner, 'assignment that did not pass');

  await page.goto(`/admin/courses/${courseId}/grading?show=all`);
  await openWork(page, student.name);
  const allow = page.getByRole('button', { name: 'Daj dodatkowe podejście' });
  await allow.click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Kursant ma jeszcze jedno podejście.' }),
  ).toBeVisible();
  await expect(allow).toHaveCount(0);
  await learner.reload();
  await hydrated(handIn(learner));
  await answer.fill('Zaczynam od pytania, słucham i na końcu proponuję termin.');
  await handIn(learner).click();
  await expectState(learner, 'Czeka na ocenę', { focused: true });
  await learner.context().close();
});
