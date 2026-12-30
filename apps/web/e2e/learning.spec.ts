import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  addLesson,
  addModule,
  addStudent,
  ANNA,
  dayFromToday,
  demoStudentArea,
  expectAccessible,
  hydrated,
  newBrowser,
  newCourse,
  newStudent,
  publishCourse,
  signInAsAnna,
  signInWithLink,
  TOMASZ,
  writeLessonContent,
} from './support';

// PLAN item 2.3b on the demo platform (ADR 0029): students learn in the student area (mockups StudentHome,
// StudentCourse, Lesson and their mobile versions): the course page, lessons completed with the button, release after
// enrolment (drip), a prerequisite course, comments, and the creator's preview. Watching a video to its end is in
// media.spec.ts, whose tests keep the platform's video provider on the installation's storage. A text lesson gets its
// content before its course is published (PLAN 2.3c, lesson-content.spec.ts). The e2e database is reused between
// runs, so every course and student is this run's own.
test.use({ locale: 'pl-PL' });
// Each test is a journey through the panel, its content editor and one or two student browsers (the comments one
// posts 23 comments).
test.describe.configure({ timeout: 120_000 });

const run = randomUUID().slice(0, 8);
const LESSON_URL = /\/learn\/courses\/[a-z0-9-]+\/lessons\/[0-9a-f-]{36}$/;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const courseCard = (page: Page, title: string) =>
  page.getByRole('main').getByRole('listitem').filter({ hasText: title });
const moduleSection = (page: Page, title: string) => page.getByRole('region', { name: title });

test.beforeEach(async ({ page, baseURL }) => {
  await signInAsAnna(page, baseURL);
});

test('lessons completed with the button: done and undone, progress follows, also on a phone', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs tekstowy ${run}`;
  const slug = `kurs-tekstowy-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Podstawy');
  const first = await addLesson(page, 'Podstawy', 'Pierwsza lekcja', 'Tekst');
  const second = await addLesson(page, 'Podstawy', 'Druga lekcja', 'Tekst');
  await writeLessonContent(page, courseId, first, 'Od czego zacząć');
  await writeLessonContent(page, courseId, second, 'Co dalej');
  await publishCourse(page);
  const student = newStudent(run, 'tekst');
  await addStudent(page, courseId, student.email);

  // The home: the course's card with its progress, where to go next and "Zacznij".
  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  const card = courseCard(learner, title);
  await expect(card.getByRole('progressbar', { name: 'Postęp: 0%' })).toBeVisible();
  await expect(card).toContainText('1 moduł · 2 lekcje');
  await expect(card).toContainText('0% · następna: „Pierwsza lekcja”');
  await expect(card).toContainText('Zacznij');
  await expect(learner.getByRole('region', { name: 'Kontynuuj naukę' })).toHaveCount(0);
  await expectAccessible(learner, 'student home');

  // The course: access, progress and the program.
  await card.getByRole('link', { name: title }).click();
  await expect(learner).toHaveURL(`${area}/learn/courses/${slug}`);
  await expect(heading(learner)).toHaveText(title);
  await expect(learner).toHaveTitle(`${title} · Akademia Anny`);
  // The platform's address serves its built pages, but /learn stays the student area's (ADR 0027, 0028).
  const served = await learner.goto(`${area}/learn/courses/${slug}`);
  expect(served?.status()).toBe(200);
  expect(served?.headers()['x-robots-tag']).toContain('noindex');
  await expect(heading(learner)).toHaveText(title);
  await expect(learner.getByRole('link', { name: 'Wróć: Moje kursy' })).toHaveAttribute(
    'href',
    '/learn',
  );
  await expect(learner.getByText('dostęp bez limitu czasu')).toBeVisible();
  await expect(learner.getByText('0% ukończone · 0 z 2 lekcji')).toBeVisible();
  const program = moduleSection(learner, 'Moduł 1 · Podstawy');
  await expect(program).toContainText('0 z 2');
  await expect(program.getByRole('link')).toHaveText([
    /Pierwsza lekcja\s*Tekst/,
    /Druga lekcja\s*Tekst/,
  ]);
  await expect(program.getByRole('img', { name: 'do zrobienia' })).toHaveCount(2);
  await expectAccessible(learner, 'student course');

  // The lesson: its place, the way on, and the button.
  await learner.getByRole('link', { name: 'Zacznij' }).click();
  await expect(learner).toHaveURL(LESSON_URL);
  const firstLesson = learner.url();
  await expect(heading(learner)).toHaveText('Pierwsza lekcja');
  await expect(learner).toHaveTitle(`Pierwsza lekcja · Akademia Anny`);
  await expect(learner.getByText('Moduł 1 · lekcja 1 z 2')).toBeVisible();
  await expect(learner.getByText('‹ Poprzednia')).toHaveAttribute('aria-disabled', 'true');
  const sidebar = learner.getByRole('complementary', { name: 'Program modułu' });
  await expect(sidebar.getByRole('heading')).toHaveText('Moduł 1 · Podstawy');
  await expect(sidebar.getByRole('link', { name: 'Pierwsza lekcja' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const markDone = learner.getByRole('button', { name: 'Oznacz jako ukończoną' });
  await expectAccessible(learner, 'lesson');
  await hydrated(markDone);
  await markDone.click();
  const done = learner.getByRole('button', { name: '✓ Ukończona' });
  await expect(done).toBeVisible();

  await sidebar.getByRole('link', { name: 'Cały program →' }).click();
  await expect(learner.getByText('50% ukończone · 1 z 2 lekcji')).toBeVisible();
  await expect(program).toContainText('1 z 2');
  await expect(program.getByRole('img', { name: 'ukończona' })).toHaveCount(1);
  await expect(learner.getByRole('link', { name: 'Kontynuuj lekcję' })).toBeVisible();

  // The home continues with the next lesson.
  await learner.getByRole('link', { name: 'Wróć: Moje kursy' }).click();
  await expect(card).toContainText('50% · następna: „Druga lekcja”');
  await expect(card).toContainText('Kontynuuj');
  await expect(card.getByRole('progressbar', { name: 'Postęp: 50%' })).toBeVisible();
  const resume = learner.getByRole('region', { name: 'Kontynuuj naukę' });
  await expect(resume).toContainText(`Kontynuuj · ${title} · Moduł 1`);
  await expect(resume.getByRole('link', { name: 'Druga lekcja' })).toBeVisible();
  await expectAccessible(learner, 'student home with progress');

  // Undone: the course goes back with it.
  await learner.goto(firstLesson);
  await hydrated(done);
  await done.click();
  await expect(markDone).toBeVisible();
  await learner.getByRole('link', { name: 'Następna ›' }).click();
  await expect(heading(learner)).toHaveText('Druga lekcja');
  await expect(learner.getByText('Następna ›')).toHaveAttribute('aria-disabled', 'true');
  await learner.getByRole('link', { name: 'Cały program →' }).click();
  await expect(learner.getByText('0% ukończone · 0 z 2 lekcji')).toBeVisible();

  // On a phone: the menu at the bottom, the account in it, and the button across the screen.
  const phone = await newBrowser(browser, baseURL, {
    viewport: { width: 390, height: 844 },
    storageState: await learner.context().storageState(),
  });
  await phone.goto(firstLesson);
  const menu = phone.getByRole('navigation', { name: 'Menu' });
  await expect(menu.getByRole('link', { name: 'Moje kursy' })).toBeVisible();
  await expect(phone.getByRole('button', { name: `Moje konto: ${student.name}` })).toBeHidden();
  const phoneDone = phone.getByRole('button', { name: 'Oznacz jako ukończoną' });
  const button = await phoneDone.boundingBox();
  const content = await phone.getByRole('main').boundingBox();
  expect(button?.width ?? 0).toBeGreaterThan((content?.width ?? 0) - 48);
  await expectAccessible(phone, 'lesson on a phone');
  await hydrated(phoneDone);
  await phoneDone.click();
  await expect(phone.getByRole('button', { name: '✓ Ukończona' })).toBeVisible();
  const account = menu.getByRole('button', { name: 'Konto' });
  await hydrated(account);
  await account.click();
  await expect(account).toHaveAttribute('aria-expanded', 'true');
  await expect(phone.getByRole('button', { name: 'Wyloguj' })).toBeVisible();
  await phone.keyboard.press('Escape');
  await menu.getByRole('link', { name: 'Moje kursy' }).click();
  await expect(phone).toHaveURL(`${area}/learn`);
  await expect(menu.getByRole('link', { name: 'Moje kursy' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(courseCard(phone, title)).toContainText('50% · następna: „Druga lekcja”');
  await expectAccessible(phone, 'student home on a phone');
  await phone.context().close();
  await learner.context().close();
});

test('a lesson released a week after enrolment, and courses that are not the student’s', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z dripem ${run}`;
  const slug = `drip-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Tydzień 1');
  const startId = await addLesson(page, 'Tydzień 1', 'Na start', 'Tekst');
  const lockedId = await addLesson(page, 'Tydzień 1', 'Po tygodniu', 'Tekst', async (editor) => {
    await editor
      .getByRole('combobox', { name: 'Kiedy dostępna' })
      .selectOption({ label: 'X dni po zapisie' });
    await editor.getByRole('textbox', { name: 'Liczba dni po zapisie' }).fill('7');
    await editor.getByRole('button', { name: 'Zapisz lekcję' }).click();
    await expect(editor.getByRole('status').filter({ hasText: '✓ Zapisano' })).toBeVisible();
  });
  await writeLessonContent(page, courseId, startId, 'Pierwszy tydzień');
  await writeLessonContent(page, courseId, lockedId, 'Drugi tydzień');
  await publishCourse(page);
  const student = newStudent(run, 'drip');
  await addStudent(page, courseId, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(`${area}/learn/courses/${slug}`);
  const opensOn = dayFromToday(7);
  const program = moduleSection(learner, 'Moduł 1 · Tydzień 1');
  await expect(program.getByRole('link')).toHaveText([/Na start/]);
  const locked = program.locator('[aria-disabled="true"]');
  await expect(locked).toContainText('Po tygodniu');
  await expect(locked).toContainText(`Dostępna od ${opensOn}`);
  await expect(locked.getByRole('img', { name: 'zablokowana' })).toBeVisible();
  await expectAccessible(learner, 'student course with a locked lesson');

  // Beside an open lesson, the module's program names each lesson's state, and when the locked one opens.
  await program.getByRole('link', { name: /Na start/ }).click();
  const sidebar = learner.getByRole('complementary', { name: 'Program modułu' });
  await expect(sidebar.getByRole('link', { name: /Na start/ })).toHaveAccessibleName(
    'w trakcie Na start',
  );
  const lockedInProgram = sidebar.locator('[aria-disabled="true"]');
  await expect(lockedInProgram.getByRole('img', { name: 'zablokowana' })).toBeVisible();
  await expect(lockedInProgram).toContainText('Po tygodniu');
  await expect(lockedInProgram).toContainText(`Dostępna od ${opensOn}`);

  // Opened directly, the lesson says when it opens.
  await learner.goto(`${area}/learn/courses/${slug}/lessons/${lockedId}`);
  await expect(heading(learner)).toHaveText(`Ta lekcja otworzy się ${opensOn}`);
  await expect(learner.getByText('Autorka udostępnia materiał stopniowo.')).toBeVisible();
  await expect(learner.getByRole('button', { name: 'Oznacz jako ukończoną' })).toHaveCount(0);
  await expect(learner.getByRole('region', { name: /Pytania i komentarze/ })).toHaveCount(0);
  await expectAccessible(learner, 'locked lesson');
  await learner.getByRole('link', { name: 'Wróć do programu' }).click();
  await expect(learner).toHaveURL(`${area}/learn/courses/${slug}`);
  await learner.context().close();

  // Someone else's course: nothing of it shows.
  const other = await newBrowser(browser, baseURL);
  await other.goto(`${area}/learn/login`);
  await hydrated(other.getByRole('button', { name: 'Wyślij link do logowania' }));
  await other.getByRole('textbox', { name: 'E-mail' }).fill(TOMASZ.email);
  await other.getByRole('radio', { name: /^Hasło/ }).click();
  await other.getByLabel(/^Hasło/).fill(TOMASZ.password);
  await other.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(other).toHaveURL(`${area}/learn`);
  await other.goto(`${area}/learn/courses/${slug}`);
  await expect(heading(other)).toHaveText('Nie masz dostępu do tego kursu');
  await expect(other.getByText('Ten kurs nie jest przypisany do Twojego konta.')).toBeVisible();
  await expect(other.getByText(title)).toHaveCount(0);
  await other.goto(`${area}/learn/courses/${slug}/lessons/${lockedId}`);
  await expect(heading(other)).toHaveText('Nie masz dostępu do tej lekcji');
  await expectAccessible(other, 'lesson without access');
  await other.getByRole('link', { name: 'Wróć do moich kursów' }).click();
  await expect(other).toHaveURL(`${area}/learn`);
  await other.context().close();
});

test('a course that requires another opens once the other is completed', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const firstTitle = `Kurs pierwszy ${run}`;
  const firstSlug = `pierwszy-krok-${run}`;
  const firstId = await newCourse(page, firstTitle, firstSlug);
  await addModule(page, 'Wstęp');
  const introId = await addLesson(page, 'Wstęp', 'Lekcja wstępna', 'Tekst');
  await writeLessonContent(page, firstId, introId, 'Na początek');
  await publishCourse(page);
  const secondTitle = `Kurs drugi ${run}`;
  const secondSlug = `drugi-krok-${run}`;
  const secondId = await newCourse(page, secondTitle, secondSlug);
  await addModule(page, 'Dalej');
  const nextId = await addLesson(page, 'Dalej', 'Lekcja dalsza', 'Tekst');
  await writeLessonContent(page, secondId, nextId, 'Dalszy krok');
  await publishCourse(page);
  await page.goto(`/admin/courses/${secondId}/settings`);
  const save = page.getByRole('button', { name: 'Zapisz zmiany' });
  await hydrated(save);
  await page
    .getByRole('combobox', { name: 'Wymagany wcześniejszy kurs' })
    .selectOption({ label: firstTitle });
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Zapisano zmiany' })).toBeVisible();
  const student = newStudent(run, 'kolejnosc');
  await addStudent(page, firstId, student.email);
  await addStudent(page, secondId, student.email);

  const area = demoStudentArea(baseURL);
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await expect(courseCard(learner, secondTitle)).toContainText(
    `Najpierw ukończ kurs „${firstTitle}”`,
  );
  await learner.goto(`${area}/learn/courses/${secondSlug}`);
  await expect(
    learner.getByRole('heading', { level: 2, name: `Najpierw ukończ kurs „${firstTitle}”` }),
  ).toBeVisible();
  await expect(learner.getByRole('link', { name: 'Kontynuuj lekcję' })).toHaveCount(0);
  await expect(learner.getByRole('link', { name: 'Zacznij' })).toHaveCount(0);
  const program = moduleSection(learner, 'Moduł 1 · Dalej');
  await expect(program.getByRole('link')).toHaveCount(0);
  await expect(program.locator('[aria-disabled="true"]')).toContainText('Lekcja dalsza');
  await expectAccessible(learner, 'course behind a prerequisite');

  await learner.getByRole('link', { name: `Przejdź do kursu „${firstTitle}”` }).click();
  await expect(learner).toHaveURL(`${area}/learn/courses/${firstSlug}`);
  await learner.getByRole('link', { name: 'Zacznij' }).click();
  await expect(heading(learner)).toHaveText('Lekcja wstępna');
  const markDone = learner.getByRole('button', { name: 'Oznacz jako ukończoną' });
  await hydrated(markDone);
  await markDone.click();
  await expect(learner.getByRole('button', { name: '✓ Ukończona' })).toBeVisible();
  await learner.goto(`${area}/learn/courses/${firstSlug}`);
  await expect(learner.getByText('100% ukończone · 1 z 1 lekcji')).toBeVisible();
  await expect(learner.getByText(`✓ Ukończony ${dayFromToday(0)}`)).toBeVisible();

  await learner.goto(`${area}/learn/courses/${secondSlug}`);
  await expect(learner.getByRole('heading', { name: /^Najpierw ukończ kurs/ })).toHaveCount(0);
  await learner.getByRole('link', { name: 'Zacznij' }).click();
  await expect(heading(learner)).toHaveText('Lekcja dalsza');
  await learner.goto(`${area}/learn`);
  await expect(courseCard(learner, firstTitle)).toContainText(`✓ Ukończony ${dayFromToday(0)}`);
  await expect(courseCard(learner, firstTitle)).toContainText('Zobacz kurs');
  await expect(courseCard(learner, secondTitle)).toContainText('0% · następna: „Lekcja dalsza”');
  await learner.context().close();
});

test('comments: rules, the student’s own, older pages, and the creator’s preview as the author', async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const title = `Kurs z pytaniami ${run}`;
  const slug = `pytania-${run}`;
  const courseId = await newCourse(page, title, slug);
  await addModule(page, 'Rozmowy');
  const lessonId = await addLesson(page, 'Rozmowy', 'Lekcja z pytaniami', 'Tekst');
  await writeLessonContent(page, courseId, lessonId, 'Pytania do lekcji');
  await publishCourse(page);
  const student = newStudent(run, 'pytajacy');
  await addStudent(page, courseId, student.email);

  const area = demoStudentArea(baseURL);
  const lessonUrl = `${area}/learn/courses/${slug}/lessons/${lessonId}`;
  const learner = await newBrowser(browser, baseURL);
  await signInWithLink(learner, request, area, student.email);
  await learner.goto(lessonUrl);
  const comments = learner.getByRole('region', { name: /^Pytania i komentarze/ });
  await expect(comments.getByRole('heading')).toHaveText('Pytania i komentarze (0)');
  await expect(comments).toContainText('Nikt jeszcze nie skomentował tej lekcji.');
  const field = comments.getByRole('textbox', { name: 'Twój komentarz' });
  await expect(field).toHaveAccessibleDescription('Widoczny dla kursantów tego kursu i autorki.');
  const publish = comments.getByRole('button', { name: 'Opublikuj' });
  await hydrated(publish);

  // The rules, inline under the field.
  await publish.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription('Napisz komentarz.');
  await field.fill(' a ');
  await expect(field).toHaveAccessibleDescription('Minimum 2 znaki.');
  await field.fill('x'.repeat(2001));
  await expect(comments.getByText('2001/2000')).toBeVisible();
  await expect(field).toHaveAccessibleDescription('Maksymalnie 2000 znaków (teraz 2001).');
  await expectAccessible(learner, 'comment with an error');

  // Published with its line breaks, under the student's name.
  await field.fill('Czy ćwiczenie można zrobić na piśmie?\nI wysłać później?');
  await publish.click();
  await expect(
    comments.getByRole('status').filter({ hasText: '✓ Komentarz opublikowany' }),
  ).toBeVisible();
  await expect(field).toHaveValue('');
  await expect(comments.getByRole('heading')).toHaveText('Pytania i komentarze (1)');
  const question = comments.getByRole('listitem').filter({ hasText: 'Czy ćwiczenie' });
  await expect(question).toContainText(student.name);
  await expect(question).toContainText('dziś');
  expect(await question.locator('p').last().innerText()).toBe(
    'Czy ćwiczenie można zrobić na piśmie?\nI wysłać później?',
  );
  await expectAccessible(learner, 'lesson with a comment');

  // The student deletes their own comment after confirming.
  await field.fill('Do usunięcia');
  await publish.click();
  await expect(comments.getByRole('heading')).toHaveText('Pytania i komentarze (2)');
  const mistake = comments.getByRole('listitem').filter({ hasText: 'Do usunięcia' });
  await mistake.getByRole('button', { name: `Usuń komentarz: ${student.name}, dziś` }).click();
  const confirm = learner.getByRole('dialog', { name: 'Usunąć komentarz?' });
  await expect(confirm).toContainText('Komentarz zniknie dla wszystkich kursantów tego kursu.');
  await confirm.getByRole('button', { name: 'Usuń komentarz' }).click();
  await expect(confirm).toHaveCount(0);
  const deleted = comments.getByRole('status').filter({ hasText: 'Usunięto komentarz.' });
  await expect(deleted).toBeFocused();
  await expect(mistake).toHaveCount(0);
  await expect(comments.getByRole('heading')).toHaveText('Pytania i komentarze (1)');
  // Cancelled, the confirmation gives the focus back to the comment's button.
  const keep = question.getByRole('button', { name: `Usuń komentarz: ${student.name}, dziś` });
  await keep.click();
  await confirm.getByRole('button', { name: 'Anuluj' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(keep).toBeFocused();
  await expect(deleted).toHaveCount(0);

  // Five comments a minute: the sixth waits (the deleted one no longer counts).
  for (let number = 1; number <= 4; number += 1) {
    await field.fill(`Komentarz ${student.name} ${number}`);
    await publish.click();
    await expect(comments.getByRole('heading')).toHaveText(`Pytania i komentarze (${number + 1})`);
  }
  await field.fill('Jeszcze jeden');
  await publish.click();
  await expect(field).toHaveAccessibleDescription('Za dużo komentarzy naraz. Spróbuj za chwilę.');
  await expect(comments.getByRole('heading')).toHaveText('Pytania i komentarze (5)');

  // Other students fill more than a page (twenty).
  for (const name of ['druga', 'trzecia', 'czwarta']) {
    const other = newStudent(run, name);
    await addStudent(page, courseId, other.email);
    const otherPage = await newBrowser(browser, baseURL);
    await signInWithLink(otherPage, request, area, other.email);
    await otherPage.goto(lessonUrl);
    const otherComments = otherPage.getByRole('region', { name: /^Pytania i komentarze/ });
    const otherPublish = otherComments.getByRole('button', { name: 'Opublikuj' });
    await hydrated(otherPublish);
    for (let number = 1; number <= 5; number += 1) {
      await otherComments
        .getByRole('textbox', { name: 'Twój komentarz' })
        .fill(`${name} ${number}`);
      await otherPublish.click();
      await expect(
        otherComments.getByRole('listitem').filter({ hasText: `${name} ${number}` }),
      ).toBeVisible();
    }
    await otherPage.context().close();
  }

  // The creator opens "Podgląd" from the lesson editor, signs in on the platform's address and lands on the lesson.
  await page.goto(`/admin/courses/${courseId}/lessons/${lessonId}`);
  const preview = page.getByRole('link', { name: /^Podgląd/ });
  await expect(preview).toHaveAttribute('href', lessonUrl);
  await expect(preview).toHaveAttribute('target', '_blank');
  const creator = await newBrowser(browser, baseURL);
  await creator.goto(lessonUrl);
  await expect(creator).toHaveURL(
    `${area}/learn/login?${new URLSearchParams({ callbackURL: new URL(lessonUrl).pathname })}`,
  );
  const submit = creator.getByRole('button', { name: 'Wyślij link do logowania' });
  await hydrated(submit);
  await creator.getByRole('textbox', { name: 'E-mail' }).fill(ANNA.email);
  await creator.getByRole('radio', { name: /^Hasło/ }).click();
  await creator.getByLabel(/^Hasło/).fill(ANNA.password);
  await creator.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(creator).toHaveURL(lessonUrl);
  await expect(heading(creator)).toHaveText('Lekcja z pytaniami');
  await expect(creator.getByText(/^Podgląd: tak kursanci widzą ten kurs/)).toBeVisible();
  await expect(creator.getByRole('button', { name: 'Oznacz jako ukończoną' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expectAccessible(creator, 'lesson preview');

  // The creator answers as the author: twenty-one comments now.
  const creatorComments = creator.getByRole('region', { name: /^Pytania i komentarze/ });
  await hydrated(creatorComments.getByRole('button', { name: 'Opublikuj' }));
  await creatorComments
    .getByRole('textbox', { name: 'Twój komentarz' })
    .fill('Tak, ważne, żeby potem powiedzieć to na głos.');
  await creatorComments.getByRole('button', { name: 'Opublikuj' }).click();
  const answer = creatorComments.getByRole('listitem').filter({ hasText: 'Tak, ważne' });
  await expect(answer).toContainText('Anna Kowalska · autorka');
  await expect(creatorComments.getByRole('heading')).toHaveText('Pytania i komentarze (21)');

  // Twenty per page: the older one on request, focused and announced.
  await learner.reload();
  await expect(comments.getByRole('listitem')).toHaveCount(20);
  await expect(comments.getByRole('listitem').first()).toContainText('Anna Kowalska · autorka');
  await expect(comments.getByRole('listitem').first().getByRole('button')).toHaveCount(0);
  const older = comments.getByRole('button', { name: 'Pokaż starsze' });
  await hydrated(older);
  await older.click();
  await expect(comments.getByRole('listitem')).toHaveCount(21);
  await expect(comments.getByRole('listitem').last()).toContainText('Czy ćwiczenie');
  await expect(comments.getByRole('listitem').last()).toBeFocused();
  await expect(comments.getByRole('status').filter({ hasText: 'Załadowano' })).toHaveText(
    'Załadowano 1 komentarz',
  );
  await expect(older).toHaveCount(0);

  // The creator deletes a student's comment.
  await creatorComments
    .getByRole('listitem')
    .filter({ hasText: 'czwarta 5' })
    .getByRole('button', { name: /^Usuń komentarz/ })
    .click();
  await creator
    .getByRole('dialog', { name: 'Usunąć komentarz?' })
    .getByRole('button', { name: 'Usuń komentarz' })
    .click();
  await expect(creatorComments.getByRole('heading')).toHaveText('Pytania i komentarze (20)');
  await creator.context().close();
  await learner.reload();
  await expect(comments.getByText('czwarta 5')).toHaveCount(0);
  await learner.context().close();

  // The platform's data export carries the comments with their authors' names.
  await page.goto('/admin/settings/data');
  const exportButton = page.getByRole('button', { name: 'Pobierz dane (JSON)' });
  await hydrated(exportButton);
  const downloading = page.waitForEvent('download');
  await exportButton.click();
  const exported = JSON.parse(await readFile((await (await downloading).path()) ?? '', 'utf8')) as {
    platform: { comments: unknown[] };
  };
  expect(exported.platform.comments).toContainEqual(
    expect.objectContaining({
      courseId,
      lessonId,
      authorName: 'Anna Kowalska',
      body: 'Tak, ważne, żeby potem powiedzieć to na głos.',
    }),
  );
  expect(exported.platform.comments).toContainEqual(
    expect.objectContaining({
      lessonId,
      authorName: student.name,
      body: 'Czy ćwiczenie można zrobić na piśmie?\nI wysłać później?',
    }),
  );
});
