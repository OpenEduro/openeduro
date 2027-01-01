import {
  COURSE_SETTINGS_SCHEMA,
  CourseError,
  LESSON_SCHEMA,
  MODULE_SCHEMA,
  NEW_COURSE_SCHEMA,
  DELETE_MODULE_SCHEMA,
} from '@openeduro/courses';
import { UsageLimitReached } from '@openeduro/platform';
import { EmptyAssignmentsError } from '@openeduro/assignments';
import { EmptyQuizzesError } from '@openeduro/quizzes';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  COURSE_LIST_PAGE_SIZE,
  courseAddressPreview,
  courseBadge,
  courseFailure,
  courseSettingsErrors,
  courseSettingsPayload,
  courseSettingsValues,
  lessonErrors,
  lessonPayload,
  lessonStep,
  lessonValues,
  listLimit,
  moduleDeletionErrors,
  moduleDeletionPayload,
  moduleErrors,
  modulePayload,
  moduleStep,
  moduleValues,
  movedLesson,
  movedModule,
  hoverPlace,
  lessonContentPath,
  lessonEditorPath,
  lessonMediaBase,
  newCourseErrors,
  newCoursePayload,
  newCourseTitle,
  newLessonErrors,
  pageCount,
  releaseMarker,
  searchTerm,
  withKind,
  type CourseSettingsValues,
  type LessonValues,
} from './course-forms';

const NEW_COURSE = {
  title: 'Asertywna komunikacja',
  slug: 'asertywna-komunikacja',
  language: 'pl',
  start: 'empty',
  sourceId: '',
};
const SOURCE_ID = '7f1d6a52-4a3e-4f41-9d55-2b1c64a1e0b3';

describe('newCourseErrors (mockup NewCourse)', () => {
  it('accepts a name, an address and an empty start', () => {
    expect(newCourseErrors(NEW_COURSE)).toEqual({});
  });

  it('asks for the name and the address', () => {
    expect(newCourseErrors({ ...NEW_COURSE, title: '  ', slug: '' })).toEqual({
      title: { key: 'required' },
      slug: { key: 'required' },
    });
  });

  it('checks the length of the trimmed name', () => {
    expect(newCourseErrors({ ...NEW_COURSE, title: ' Ab ' })).toEqual({
      title: { key: 'minLength', values: { min: 3 } },
    });
    expect(newCourseErrors({ ...NEW_COURSE, title: 'x'.repeat(121) })).toEqual({
      title: { key: 'maxLength', values: { max: 120, count: 121 } },
    });
  });

  it.each(['Asertywna komunikacja', 'kurs_1', 'a--b', '-kurs', 'kurs-', 'żółw'])(
    'refuses the address %j',
    (slug) => {
      expect(newCourseErrors({ ...NEW_COURSE, slug })).toEqual({ slug: { key: 'slugFormat' } });
    },
  );

  it('checks the address length before its pattern, as the mockup does', () => {
    expect(newCourseErrors({ ...NEW_COURSE, slug: 'a'.repeat(81) })).toEqual({
      slug: { key: 'maxLength', values: { max: 80, count: 81 } },
    });
  });

  it('asks for the course to copy only when copying', () => {
    expect(newCourseErrors({ ...NEW_COURSE, start: 'copy' })).toEqual({
      sourceId: { key: 'chooseSource' },
    });
    expect(newCourseErrors({ ...NEW_COURSE, start: 'copy', sourceId: SOURCE_ID })).toEqual({});
    expect(newCourseErrors({ ...NEW_COURSE, sourceId: '' })).toEqual({});
  });
});

describe('newCourseTitle (the address follows the name)', () => {
  it('fills an empty address from the name', () => {
    expect(newCourseTitle({ ...NEW_COURSE, title: '', slug: '' }, 'Pewność siebie')).toEqual({
      ...NEW_COURSE,
      title: 'Pewność siebie',
      slug: 'pewnosc-siebie',
    });
  });

  it('keeps following while the address is still the one built from the name', () => {
    const typed = { ...NEW_COURSE, title: 'Pewność', slug: 'pewnosc' };
    expect(newCourseTitle(typed, 'Pewność siebie').slug).toBe('pewnosc-siebie');
    expect(newCourseTitle(typed, '').slug).toBe('');
  });

  it('keeps an address the creator typed', () => {
    const typed = { ...NEW_COURSE, title: 'Pewność', slug: 'moj-kurs' };
    expect(newCourseTitle(typed, 'Pewność siebie')).toEqual({
      ...typed,
      title: 'Pewność siebie',
    });
  });
});

describe('newCoursePayload', () => {
  it('sends an empty course without a source, which the module accepts', () => {
    const payload = newCoursePayload({ ...NEW_COURSE, title: '  Asertywna komunikacja ' });
    expect(payload).toEqual({
      start: 'empty',
      title: 'Asertywna komunikacja',
      slug: 'asertywna-komunikacja',
      language: 'pl',
    });
    expect(NEW_COURSE_SCHEMA.safeParse(payload).success).toBe(true);
  });

  it('sends the source of a copy', () => {
    const payload = newCoursePayload({ ...NEW_COURSE, start: 'copy', sourceId: SOURCE_ID });
    expect(payload).toEqual({
      start: 'copy',
      title: 'Asertywna komunikacja',
      slug: 'asertywna-komunikacja',
      language: 'pl',
      sourceId: SOURCE_ID,
    });
    expect(NEW_COURSE_SCHEMA.safeParse(payload).success).toBe(true);
  });

  it('sends the video template without a source', () => {
    const payload = newCoursePayload({ ...NEW_COURSE, start: 'video', sourceId: SOURCE_ID });
    expect(payload).toEqual({
      start: 'video',
      title: 'Asertywna komunikacja',
      slug: 'asertywna-komunikacja',
      language: 'pl',
    });
    expect(NEW_COURSE_SCHEMA.safeParse(payload).success).toBe(true);
  });
});

describe('courseSettingsErrors (mockup CourseSettings)', () => {
  const settings: CourseSettingsValues = {
    slug: 'pewnosc-siebie',
    visibility: 'hidden',
    access: 'lifetime',
    days: '',
    prerequisiteCourseId: '',
    capacity: '',
  };

  it('accepts an address', () => {
    expect(courseSettingsErrors(settings)).toEqual({});
  });

  it('shows the pattern message with an example', () => {
    expect(courseSettingsErrors({ ...settings, slug: 'Pewność', visibility: 'public' })).toEqual({
      slug: { key: 'slugFormatExample' },
    });
    expect(courseSettingsErrors({ ...settings, slug: '' })).toEqual({
      slug: { key: 'required' },
    });
  });

  it('needs 1–3650 whole days for access for a number of days', () => {
    const days = { ...settings, access: 'days' as const };
    expect(courseSettingsErrors(days)).toEqual({ days: { key: 'required' } });
    expect(courseSettingsErrors({ ...days, days: 'rok' })).toEqual({ days: { key: 'number' } });
    expect(courseSettingsErrors({ ...days, days: '1,5' })).toEqual({ days: { key: 'integer' } });
    expect(courseSettingsErrors({ ...days, days: '0' })).toEqual({
      days: { key: 'daysMin', values: { min: 1 } },
    });
    expect(courseSettingsErrors({ ...days, days: '3651' })).toEqual({
      days: { key: 'daysMax', values: { max: 3650 } },
    });
    expect(courseSettingsErrors({ ...days, days: ' 365 ' })).toEqual({});
    // Days typed earlier do not count once access has no limit.
    expect(courseSettingsErrors({ ...settings, days: '0' })).toEqual({});
  });

  it('takes an empty capacity as no limit, else 1–100000 seats', () => {
    expect(courseSettingsErrors({ ...settings, capacity: '0' })).toEqual({
      capacity: { key: 'valueMin', values: { min: 1 } },
    });
    expect(courseSettingsErrors({ ...settings, capacity: '100001' })).toEqual({
      capacity: { key: 'valueMax', values: { max: 100000 } },
    });
    expect(courseSettingsErrors({ ...settings, capacity: '2.5' })).toEqual({
      capacity: { key: 'integer' },
    });
    expect(courseSettingsErrors({ ...settings, capacity: '30' })).toEqual({});
  });

  it('builds what the module saves, and shows saved settings again', () => {
    const prerequisite = '0b7f4a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
    const values: CourseSettingsValues = {
      ...settings,
      slug: ' kurs ',
      access: 'days',
      days: '30',
      prerequisiteCourseId: prerequisite,
      capacity: '25',
    };
    const payload = courseSettingsPayload(values);
    expect(payload).toEqual({
      slug: 'kurs',
      visibility: 'hidden',
      access: 'days',
      days: 30,
      prerequisiteCourseId: prerequisite,
      capacity: 25,
    });
    expect(COURSE_SETTINGS_SCHEMA.safeParse(payload).success).toBe(true);
    expect(courseSettingsPayload(settings)).toEqual({
      slug: 'pewnosc-siebie',
      visibility: 'hidden',
      access: 'lifetime',
      prerequisiteCourseId: null,
      capacity: null,
    });
    expect(
      courseSettingsValues({
        slug: 'kurs',
        visibility: 'hidden',
        accessDays: 30,
        prerequisiteCourseId: prerequisite,
        capacity: 25,
      }),
    ).toEqual({ ...values, slug: 'kurs' });
  });
});

describe('courseAddressPreview', () => {
  it('shows the course path on the platform address', () => {
    expect(courseAddressPreview('anna.openeduro.app', 'pewnosc-siebie')).toBe(
      'anna.openeduro.app/courses/pewnosc-siebie',
    );
  });

  it('keeps a place for an address not typed yet', () => {
    expect(courseAddressPreview('anna.openeduro.app', '')).toBe('anna.openeduro.app/courses/…');
  });
});

const MODULE = { title: 'Moduł 1 · Fundamenty', description: '', release: 'immediately', days: '' };

describe('moduleErrors (mockup ModuleEditor)', () => {
  it('accepts a module that opens at once', () => {
    expect(moduleErrors(MODULE)).toEqual({});
    // The days only count when the module opens later.
    expect(moduleErrors({ ...MODULE, days: 'abc' })).toEqual({});
  });

  it('checks the name and the description', () => {
    expect(moduleErrors({ ...MODULE, title: '' })).toEqual({ title: { key: 'required' } });
    expect(moduleErrors({ ...MODULE, title: 'A' })).toEqual({
      title: { key: 'minLength', values: { min: 2 } },
    });
    expect(moduleErrors({ ...MODULE, title: 'x'.repeat(81) })).toEqual({
      title: { key: 'maxLength', values: { max: 80, count: 81 } },
    });
    expect(moduleErrors({ ...MODULE, description: 'x'.repeat(301) })).toEqual({
      description: { key: 'maxLength', values: { max: 300, count: 301 } },
    });
  });

  it.each([
    ['', { key: 'required' }],
    ['abc', { key: 'number' }],
    ['1,5', { key: 'integer' }],
    ['2.5', { key: 'integer' }],
    ['0', { key: 'daysMin', values: { min: 1 } }],
    ['366', { key: 'daysMax', values: { max: 365 } }],
  ])('checks the days %j', (days, error) => {
    expect(moduleErrors({ ...MODULE, release: 'days', days })).toEqual({ days: error });
  });

  it('accepts days within 1–365', () => {
    expect(moduleErrors({ ...MODULE, release: 'days', days: ' 7 ' })).toEqual({});
    expect(moduleErrors({ ...MODULE, release: 'days', days: '365' })).toEqual({});
  });
});

describe('modulePayload and moduleValues', () => {
  it('sends what the module accepts', () => {
    const later = modulePayload({
      title: ' Praktyka ',
      description: ' Ćwiczenia ',
      release: 'days',
      days: '14',
    });
    expect(later).toEqual({
      title: 'Praktyka',
      description: 'Ćwiczenia',
      release: 'days',
      days: 14,
    });
    expect(MODULE_SCHEMA.safeParse(later).success).toBe(true);
    const now = modulePayload(MODULE);
    expect(now).toEqual({ title: 'Moduł 1 · Fundamenty', release: 'immediately' });
    expect(MODULE_SCHEMA.safeParse(now).success).toBe(true);
  });

  it('fills the dialog from a saved module', () => {
    expect(moduleValues({ title: 'Praktyka', description: null, releaseAfterDays: null })).toEqual({
      title: 'Praktyka',
      description: '',
      release: 'immediately',
      days: '',
    });
    expect(moduleValues({ title: 'Praktyka', description: 'Opis', releaseAfterDays: 7 })).toEqual({
      title: 'Praktyka',
      description: 'Opis',
      release: 'days',
      days: '7',
    });
  });
});

describe('moduleDeletionErrors and moduleDeletionPayload', () => {
  const NAME = 'Moduł 2 · Komunikacja';

  it('needs nothing when the module stays', () => {
    const keep = { choice: 'keep', targetModuleId: '', confirmName: '' } as const;
    expect(moduleDeletionErrors(keep, NAME)).toEqual({});
    expect(moduleDeletionPayload(keep)).toBeNull();
  });

  it('asks where the lessons go', () => {
    const move = { choice: 'move', targetModuleId: '', confirmName: '' } as const;
    expect(moduleDeletionErrors(move, NAME)).toEqual({ targetModuleId: { key: 'chooseTarget' } });
    const chosen = { ...move, targetModuleId: SOURCE_ID };
    expect(moduleDeletionErrors(chosen, NAME)).toEqual({});
    expect(moduleDeletionPayload(chosen)).toEqual({ lessons: 'move', targetModuleId: SOURCE_ID });
    expect(DELETE_MODULE_SCHEMA.safeParse(moduleDeletionPayload(chosen)).success).toBe(true);
  });

  it('asks for the exact module name before deleting the lessons too', () => {
    const drop = { choice: 'delete', targetModuleId: '', confirmName: '' } as const;
    expect(moduleDeletionErrors(drop, NAME)).toEqual({ confirmName: { key: 'required' } });
    expect(moduleDeletionErrors({ ...drop, confirmName: 'moduł 2' }, NAME)).toEqual({
      confirmName: { key: 'nameMismatch' },
    });
    expect(moduleDeletionErrors({ ...drop, confirmName: ` ${NAME} ` }, NAME)).toEqual({});
    expect(moduleDeletionPayload(drop)).toEqual({ lessons: 'delete' });
  });

  it('deletes a module without lessons without asking for its name', () => {
    const drop = { choice: 'delete', targetModuleId: '', confirmName: '' } as const;
    expect(moduleDeletionErrors(drop, NAME, 0)).toEqual({});
    expect(moduleDeletionErrors(drop, NAME, 2)).toEqual({ confirmName: { key: 'required' } });
  });
});

describe('newLessonErrors (the "Dodaj lekcję" dialog)', () => {
  it('checks the title', () => {
    expect(newLessonErrors({ title: 'Wstęp do kursu', kind: 'video' })).toEqual({});
    expect(newLessonErrors({ title: '', kind: 'text' })).toEqual({ title: { key: 'required' } });
    expect(newLessonErrors({ title: 'Ab', kind: 'text' })).toEqual({
      title: { key: 'minLength', values: { min: 3 } },
    });
  });
});

const LESSON: LessonValues = {
  title: 'Jak mówić o swoich sukcesach',
  kind: 'video',
  release: 'immediately',
  days: '',
  date: '',
  completion: 'watch',
  freePreview: false,
};

describe('lessonErrors (mockup LessonEditor)', () => {
  it('accepts a lesson that opens at once', () => {
    expect(lessonErrors(LESSON)).toEqual({});
  });

  it('checks the title', () => {
    expect(lessonErrors({ ...LESSON, title: 'x'.repeat(121) })).toEqual({
      title: { key: 'maxLength', values: { max: 120, count: 121 } },
    });
  });

  it('checks the days of a later release', () => {
    expect(lessonErrors({ ...LESSON, release: 'days', days: '400' })).toEqual({
      days: { key: 'daysMax', values: { max: 365 } },
    });
    expect(lessonErrors({ ...LESSON, release: 'days', days: '7' })).toEqual({});
  });

  it('asks for a real date of a dated release', () => {
    expect(lessonErrors({ ...LESSON, release: 'date' })).toEqual({ date: { key: 'chooseDate' } });
    expect(lessonErrors({ ...LESSON, release: 'date', date: '2027-02-30' })).toEqual({
      date: { key: 'date' },
    });
    expect(lessonErrors({ ...LESSON, release: 'date', date: '2027-01-15' })).toEqual({});
  });
});

describe('lessonPayload, lessonValues and withKind', () => {
  it('sends only the chosen release, which the module accepts', () => {
    const cases = [
      [{ ...LESSON, days: '5', date: '2027-01-15' }, { release: 'immediately' }],
      [
        { ...LESSON, release: 'days', days: '7' },
        { release: 'days', days: 7 },
      ],
      [
        { ...LESSON, release: 'date', date: '2027-01-15' },
        { release: 'date', date: '2027-01-15' },
      ],
    ] as const;
    for (const [values, release] of cases) {
      const payload = lessonPayload({ ...values, title: ` ${values.title} ` });
      expect(payload).toEqual({
        title: 'Jak mówić o swoich sukcesach',
        kind: 'video',
        completion: 'watch',
        freePreview: false,
        ...release,
      });
      expect(LESSON_SCHEMA.safeParse(payload).success).toBe(true);
    }
  });

  it('fills the editor from a saved lesson', () => {
    const saved = {
      title: 'Lekcja',
      kind: 'text',
      completion: 'button',
      freePreview: true,
      releaseAfterDays: null,
      releaseOn: null,
    } as const;
    expect(lessonValues(saved)).toEqual({
      title: 'Lekcja',
      kind: 'text',
      release: 'immediately',
      days: '',
      date: '',
      completion: 'button',
      freePreview: true,
    });
    expect(lessonValues({ ...saved, releaseAfterDays: 7 })).toMatchObject({
      release: 'days',
      days: '7',
    });
    expect(lessonValues({ ...saved, releaseOn: '2027-01-15' })).toMatchObject({
      release: 'date',
      date: '2027-01-15',
    });
  });

  it('resets a way of completing that the new kind does not have', () => {
    expect(withKind(LESSON, 'text')).toEqual({ ...LESSON, kind: 'text', completion: 'button' });
    expect(withKind({ ...LESSON, completion: 'button' }, 'audio').completion).toBe('button');
    expect(withKind({ ...LESSON, kind: 'text', completion: 'button' }, 'video')).toEqual({
      ...LESSON,
      completion: 'button',
    });
  });
});

describe('courseFailure (refusals of the courses module)', () => {
  it('puts a taken address under the address', () => {
    expect(courseFailure(new CourseError('slug-taken'))).toEqual({
      kind: 'fields',
      fields: { slug: { key: 'slugTaken' } },
    });
  });

  it('puts a prerequisite that would close a cycle under its select', () => {
    expect(courseFailure(new CourseError('invalid-prerequisite'))).toEqual({
      kind: 'fields',
      fields: { prerequisiteCourseId: { key: 'prerequisiteCycle' } },
    });
  });

  it('turns other refusals into a notice above the form', () => {
    expect(courseFailure(new CourseError('no-lessons'))).toEqual({
      kind: 'notice',
      notice: 'noLessons',
    });
    expect(courseFailure(new CourseError('not-found'))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(courseFailure(new CourseError('invalid-target'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
    expect(courseFailure(new Error('connection lost'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
  });

  it('marks the fields a module schema refused', () => {
    const refused = z.object({ title: z.string().min(3), days: z.number() }).safeParse({
      title: 'A',
      days: 'x',
    });
    expect(courseFailure(refused.error)).toEqual({
      kind: 'fields',
      fields: { title: { key: 'invalid' }, days: { key: 'invalid' } },
    });
  });

  it('names the text lessons to fill before a course is published (PLAN 2.3c)', () => {
    const lessons = [
      { id: '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b', title: 'Wstęp' },
      { id: '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', title: 'Ćwiczenia' },
    ];
    expect(courseFailure(new CourseError('empty-text-lessons', { lessons }))).toEqual({
      kind: 'emptyTextLessons',
      lessons,
    });
  });

  it('names the quizzes without questions (ADR 0055)', () => {
    const lessons = [{ id: 'a', title: 'Egzamin' }];
    expect(courseFailure(new EmptyQuizzesError(lessons))).toEqual({
      kind: 'emptyQuizzes',
      lessons,
    });
  });

  it('names the assignments without instructions (ADR 0056)', () => {
    const lessons = [{ id: 'a', title: 'Plan' }];
    expect(courseFailure(new EmptyAssignmentsError(lessons))).toEqual({
      kind: 'emptyAssignments',
      lessons,
    });
  });

  it('keeps only the named lessons of an empty-lessons refusal that it can show', () => {
    const refusal = new CourseError('empty-text-lessons');
    Object.defineProperty(refusal, 'lessons', {
      value: [{ id: 'a', title: 'Wstęp' }, { id: 1 }, null, 'x'],
    });
    expect(courseFailure(refusal)).toEqual({
      kind: 'emptyTextLessons',
      lessons: [{ id: 'a', title: 'Wstęp' }],
    });
  });

  it('turns the refusals of a lesson’s content into the courses module’s own notices', () => {
    expect(courseFailure(new CourseError('conflict'))).toEqual({
      kind: 'refused',
      refusal: 'conflict',
    });
    expect(courseFailure(new CourseError('invalid-document'))).toEqual({
      kind: 'refused',
      refusal: 'invalidDocument',
    });
    expect(courseFailure(new CourseError('invalid-image'))).toEqual({
      kind: 'refused',
      refusal: 'invalidImage',
    });
  });

  it('reports a hosted edition limit with its numbers', () => {
    expect(courseFailure(new UsageLimitReached({ kind: 'course', amount: 1 }, 25, 25))).toEqual({
      kind: 'limit',
      used: 25,
      limit: 25,
    });
  });
});

describe('listLimit (the limit state of mockup CourseList)', () => {
  it('shows nothing when one more course can be created', () => {
    expect(listLimit({ allowed: true })).toBeNull();
  });

  it('shows the numbers of a refusing hosted edition', () => {
    expect(listLimit({ allowed: false, used: 25, limit: 25 })).toEqual({ used: 25, limit: 25 });
  });
});

describe('courseBadge and pageCount', () => {
  it.each([
    ['draft', 'public', 'draft'],
    ['draft', 'private', 'draft'],
    ['published', 'public', 'published'],
    ['published', 'hidden', 'hidden'],
    ['published', 'private', 'private'],
  ] as const)('shows %s + %s as %s', (status, visibility, badge) => {
    expect(courseBadge(status, visibility)).toBe(badge);
  });

  it('searches for the trimmed start of what was typed', () => {
    expect(searchTerm('  łagodny  ')).toBe('łagodny');
    expect(searchTerm(`${'a'.repeat(199)} b`)).toBe('a'.repeat(199));
  });

  it('drops NUL characters, which PostgreSQL text cannot hold', () => {
    expect(searchTerm('ła\u0000godny')).toBe('łagodny');
    expect(searchTerm(' \u0000 ')).toBe('');
  });

  it('pages the list five courses at a time', () => {
    expect(COURSE_LIST_PAGE_SIZE).toBe(5);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(5)).toBe(1);
    expect(pageCount(6)).toBe(2);
  });
});

describe('releaseMarker (the lesson row of the program)', () => {
  it('names a later release', () => {
    expect(releaseMarker({ releaseAfterDays: 7, releaseOn: null })).toEqual({
      kind: 'days',
      days: 7,
    });
    expect(releaseMarker({ releaseAfterDays: null, releaseOn: '2027-01-15' })).toEqual({
      kind: 'date',
      date: '2027-01-15',
    });
    expect(releaseMarker({ releaseAfterDays: null, releaseOn: null })).toBeNull();
  });
});

const lesson = (id: string) => ({ id });
const FIRST_MODULE = { id: 'm1', lessons: [lesson('a'), lesson('b')] };
const OUTLINE = [FIRST_MODULE, { id: 'm2', lessons: [] }, { id: 'm3', lessons: [lesson('c')] }];

describe('lessonStep (the ↑ and ↓ of a lesson)', () => {
  it('moves within the module', () => {
    expect(lessonStep(OUTLINE, 'a', 'down')).toEqual({ moduleId: 'm1', index: 1 });
    expect(lessonStep(OUTLINE, 'b', 'up')).toEqual({ moduleId: 'm1', index: 0 });
  });

  it('crosses into the next module at its start and the previous one at its end', () => {
    expect(lessonStep(OUTLINE, 'b', 'down')).toEqual({ moduleId: 'm2', index: 0 });
    expect(lessonStep(OUTLINE, 'c', 'up')).toEqual({ moduleId: 'm2', index: 0 });
    const filled = [FIRST_MODULE, { id: 'm2', lessons: [lesson('d')] }];
    expect(lessonStep(filled, 'd', 'up')).toEqual({ moduleId: 'm1', index: 2 });
  });

  it('stops at the ends of the course', () => {
    expect(lessonStep(OUTLINE, 'a', 'up')).toBeNull();
    expect(lessonStep(OUTLINE, 'c', 'down')).toBeNull();
    expect(lessonStep(OUTLINE, 'missing', 'down')).toBeNull();
  });
});

describe('moduleStep (the ↑ and ↓ of a module)', () => {
  it('moves one place and stops at the ends', () => {
    expect(moduleStep(OUTLINE, 'm2', 'up')).toBe(0);
    expect(moduleStep(OUTLINE, 'm2', 'down')).toBe(2);
    expect(moduleStep(OUTLINE, 'm1', 'up')).toBeNull();
    expect(moduleStep(OUTLINE, 'm3', 'down')).toBeNull();
  });
});

describe('hoverPlace (where a dragged lesson goes while it hovers; the drop saves the same place)', () => {
  it('goes below the last lesson of another module when it hovers its lower half', () => {
    expect(hoverPlace(OUTLINE, 'a', { lessonId: 'c', below: true })).toEqual({
      moduleId: 'm3',
      index: 1,
    });
    expect(hoverPlace(OUTLINE, 'a', { lessonId: 'c', below: false })).toEqual({
      moduleId: 'm3',
      index: 0,
    });
  });

  it('goes to the end of another module when it hovers the module but no lesson', () => {
    expect(hoverPlace(OUTLINE, 'a', { moduleId: 'm2' })).toEqual({ moduleId: 'm2', index: 0 });
    expect(hoverPlace(OUTLINE, 'a', { moduleId: 'm3' })).toEqual({ moduleId: 'm3', index: 1 });
  });

  it('sorts within its own module', () => {
    expect(hoverPlace(OUTLINE, 'a', { lessonId: 'b', below: true })).toEqual({
      moduleId: 'm1',
      index: 1,
    });
    expect(hoverPlace(OUTLINE, 'b', { lessonId: 'a', below: false })).toEqual({
      moduleId: 'm1',
      index: 0,
    });
  });

  it('changes nothing where it already is', () => {
    expect(hoverPlace(OUTLINE, 'a', { lessonId: 'b', below: false })).toBeNull();
    expect(hoverPlace(OUTLINE, 'a', { lessonId: 'a', below: true })).toBeNull();
    expect(hoverPlace(OUTLINE, 'a', { moduleId: 'm1' })).toBeNull();
    expect(hoverPlace(OUTLINE, 'missing', { moduleId: 'm2' })).toBeNull();
  });
});

describe('movedLesson and movedModule (the order shown before the server answers)', () => {
  it('moves a lesson to another module without changing the original', () => {
    const before = structuredClone(OUTLINE);
    expect(movedLesson(OUTLINE, 'b', { moduleId: 'm3', index: 0 })).toEqual([
      { id: 'm1', lessons: [lesson('a')] },
      { id: 'm2', lessons: [] },
      { id: 'm3', lessons: [lesson('b'), lesson('c')] },
    ]);
    expect(OUTLINE).toEqual(before);
  });

  it('moves a lesson within its module and clamps the index', () => {
    expect(movedLesson(OUTLINE, 'a', { moduleId: 'm1', index: 1 })[0]?.lessons).toEqual([
      lesson('b'),
      lesson('a'),
    ]);
    expect(movedLesson(OUTLINE, 'a', { moduleId: 'm3', index: 99 })[2]?.lessons).toEqual([
      lesson('c'),
      lesson('a'),
    ]);
  });

  it('moves a module and clamps the index', () => {
    expect(movedModule(OUTLINE, 'm3', 0).map((module) => module.id)).toEqual(['m3', 'm1', 'm2']);
    expect(movedModule(OUTLINE, 'm1', 9).map((module) => module.id)).toEqual(['m2', 'm3', 'm1']);
  });
});

describe('a lesson’s content (PLAN 2.3c, ADR 0031)', () => {
  const COURSE = '3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7';
  const LESSON = '8b9c0d1e-2f3a-4b4c-8d5e-6f7a8b9c0d1e';

  it('opens the lesson’s editor and its content editor at their own addresses', () => {
    expect(lessonEditorPath(COURSE, LESSON)).toBe(`/admin/courses/${COURSE}/lessons/${LESSON}`);
    expect(lessonContentPath(COURSE, LESSON)).toBe(
      `/admin/courses/${COURSE}/lessons/${LESSON}/content`,
    );
  });

  it('serves the lesson’s images under /learn/media, never the public /media', () => {
    expect(lessonMediaBase(LESSON)).toBe(`/learn/media/${LESSON}`);
  });
});
