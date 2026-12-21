import type { CourseDetail } from '@openeduro/courses';
import type { LessonProgressSummary } from '@openeduro/enrolments';
import { describe, expect, it } from 'vitest';
import {
  WatchTracker,
  commentAge,
  commentError,
  initials,
  isManagerRole,
  lessonMark,
  lessonPlace,
  moduleSummary,
  resumeAt,
  studentCallback,
  studentLoginUrl,
} from './learning-view';

const ZONE = 'Europe/Warsaw';

function lesson(id: string) {
  return {
    id,
    title: `Lekcja ${id}`,
    kind: 'video' as const,
    releaseAfterDays: null,
    releaseOn: null,
    completion: 'watch' as const,
    freePreview: false,
    videoId: null,
    audioFileId: null,
  };
}

const COURSE: CourseDetail = {
  id: 'c1',
  title: 'Pewność siebie w pracy',
  slug: 'pewnosc-siebie',
  language: 'pl',
  status: 'published',
  visibility: 'private',
  accessDays: null,
  prerequisiteCourseId: null,
  capacity: null,
  coverFileId: null,
  longDescription: null,
  archivedAt: null,
  modules: [
    {
      id: 'm1',
      title: 'Fundamenty',
      description: null,
      releaseAfterDays: null,
      lessons: [lesson('a')],
    },
    {
      id: 'm2',
      title: 'Komunikacja',
      description: null,
      releaseAfterDays: null,
      lessons: [lesson('b'), lesson('c'), lesson('d')],
    },
  ],
};

function progress(overrides: Partial<LessonProgressSummary> = {}): LessonProgressSummary {
  return {
    lessonId: 'a',
    completed: false,
    watchedPercent: null,
    positionSeconds: 0,
    availability: { state: 'available' },
    ...overrides,
  };
}

describe('people', () => {
  it('tells the platform managers (owner, admin) from members and students', () => {
    expect(isManagerRole('owner')).toBe(true);
    expect(isManagerRole('admin')).toBe(true);
    expect(isManagerRole('member,admin')).toBe(true);
    expect(isManagerRole('member')).toBe(false);
    expect(isManagerRole('student')).toBe(false);
    expect(isManagerRole(null)).toBe(false);
  });

  it('makes initials of the first two words', () => {
    expect(initials('Tomasz Kamiński')).toBe('TK');
    expect(initials('anna')).toBe('A');
    expect(initials('  julia  maria  p. ')).toBe('JM');
  });
});

describe('studentCallback (the student login comes back to the page it was opened from)', () => {
  it('keeps paths of the student area', () => {
    expect(studentCallback('/learn/courses/kurs/lessons/abc')).toBe(
      '/learn/courses/kurs/lessons/abc',
    );
    expect(studentCallback('/learn/courses/kurs?x=1')).toBe('/learn/courses/kurs?x=1');
    expect(studentCallback('/learn')).toBe('/learn');
  });

  it('refuses anything that leaves the student area or returns to sign-in', () => {
    for (const value of [
      undefined,
      '',
      'https://evil.example/learn',
      '//evil.example/learn',
      '/\\evil.example',
      '/admin',
      '/learn/../admin',
      '/learning',
      '/learn/login',
      '/learn/new-password?token=x',
      '/learn/courses/a b',
    ]) {
      expect(studentCallback(value)).toBe('/learn');
    }
  });

  it('builds the login address with the way back', () => {
    expect(studentLoginUrl('/learn')).toBe('/learn/login');
    expect(studentLoginUrl('/learn/courses/kurs')).toBe(
      '/learn/login?callbackURL=%2Flearn%2Fcourses%2Fkurs',
    );
    expect(studentLoginUrl('/admin')).toBe('/learn/login');
  });
});

describe('lessonPlace (mockup Lesson: "Moduł 2 · lekcja 2 z 3", ‹ Poprzednia, Następna ›)', () => {
  it('places a lesson in its module and between its neighbours in program order', () => {
    expect(lessonPlace(COURSE, 'c')).toMatchObject({
      moduleNumber: 2,
      moduleId: 'm2',
      moduleTitle: 'Komunikacja',
      lessonNumber: 2,
      lessonsInModule: 3,
      previousId: 'b',
      nextId: 'd',
    });
    expect(lessonPlace(COURSE, 'b')).toMatchObject({ previousId: 'a', nextId: 'c' });
  });

  it('has no neighbour at the ends, and no place for a lesson of another course', () => {
    expect(lessonPlace(COURSE, 'a')).toMatchObject({ previousId: null, nextId: 'b' });
    expect(lessonPlace(COURSE, 'd')).toMatchObject({ previousId: 'c', nextId: null });
    expect(lessonPlace(COURSE, 'x')).toBeNull();
  });
});

describe('lessonMark and moduleSummary (mockup StudentCourse)', () => {
  it('marks completed, started, untouched and closed lessons', () => {
    expect(lessonMark(progress({ completed: true }))).toBe('completed');
    expect(lessonMark(progress({ positionSeconds: 370 }))).toBe('in-progress');
    expect(lessonMark(progress({ watchedPercent: 5 }))).toBe('in-progress');
    expect(lessonMark(progress())).toBe('todo');
    expect(lessonMark(progress({ availability: { state: 'locked', opensOn: '2026-12-08' } }))).toBe(
      'locked',
    );
    expect(lessonMark(progress({ availability: { state: 'no-access', expiredAt: null } }))).toBe(
      'locked',
    );
    expect(lessonMark(undefined)).toBe('locked');
  });

  it('counts completed lessons, or names the first day of a module that is all closed', () => {
    expect(moduleSummary([progress({ completed: true }), progress()])).toEqual({
      kind: 'count',
      completed: 1,
      total: 2,
    });
    const locked = (opensOn: string) => progress({ availability: { state: 'locked', opensOn } });
    expect(moduleSummary([locked('2026-12-10'), locked('2026-12-08')])).toEqual({
      kind: 'opens',
      opensOn: '2026-12-08',
    });
    expect(moduleSummary([locked('2026-12-10'), progress()])).toMatchObject({ kind: 'count' });
    expect(moduleSummary([])).toEqual({ kind: 'count', completed: 0, total: 0 });
  });
});

describe('commentError (mockup Lesson, "Twój komentarz")', () => {
  it('needs 2–2000 characters after trimming', () => {
    expect(commentError('   ')).toEqual({ key: 'commentRequired', count: 0 });
    expect(commentError(' a ')).toEqual({ key: 'minLength', count: 1 });
    expect(commentError('ok')).toBeUndefined();
    expect(commentError('x'.repeat(2000))).toBeUndefined();
    expect(commentError(`${'x'.repeat(2001)}  `)).toEqual({ key: 'maxLength', count: 2001 });
  });
});

describe('commentAge (dziś, wczoraj, N dni temu, a date)', () => {
  const now = new Date('2026-12-04T10:00:00Z');

  it('counts calendar days in the platform time zone', () => {
    expect(commentAge(new Date('2026-12-03T23:30:00Z'), now, ZONE)).toEqual({ kind: 'today' });
    expect(commentAge(new Date('2026-12-03T10:00:00Z'), now, ZONE)).toEqual({ kind: 'yesterday' });
    expect(commentAge(new Date('2026-12-02T10:00:00Z'), now, ZONE)).toEqual({
      kind: 'days',
      days: 2,
    });
    expect(commentAge(new Date('2026-11-28T10:00:00Z'), now, ZONE)).toEqual({
      kind: 'days',
      days: 6,
    });
  });

  it('shows a date for older comments, with the year when it is not this one', () => {
    expect(commentAge(new Date('2026-11-27T10:00:00Z'), now, ZONE)).toMatchObject({
      kind: 'date',
      thisYear: true,
    });
    expect(commentAge(new Date('2025-12-30T10:00:00Z'), now, ZONE)).toMatchObject({
      kind: 'date',
      thisYear: false,
    });
  });

  it('treats a moment ahead of the clock as today', () => {
    expect(commentAge(new Date('2026-12-04T10:00:05Z'), now, ZONE)).toEqual({ kind: 'today' });
  });
});

describe('WatchTracker (the player counts what was played)', () => {
  it('reports whole seconds played and carries the rest', () => {
    const tracker = new WatchTracker();
    for (const seconds of [0, 0.25, 0.5, 0.75, 1, 1.25, 1.4]) tracker.update(seconds);
    expect(tracker.take()).toEqual({ deltaSeconds: 1, positionSeconds: 1 });
    for (const seconds of [1.65, 1.9, 2.15]) tracker.update(seconds);
    expect(tracker.take()).toEqual({ deltaSeconds: 1, positionSeconds: 2 });
  });

  it('does not count a seek or a jump as playback', () => {
    const tracker = new WatchTracker();
    tracker.update(0);
    tracker.update(0.5);
    tracker.seek(100);
    tracker.update(100.4);
    tracker.update(250);
    expect(tracker.take()).toEqual({ deltaSeconds: 1, positionSeconds: 250 });
  });

  it('counts faster playback up to its speed', () => {
    const tracker = new WatchTracker();
    tracker.update(0, 4);
    tracker.update(3, 4);
    tracker.update(6, 4);
    expect(tracker.take()).toEqual({ deltaSeconds: 6, positionSeconds: 6 });
  });

  it('has nothing to report while the player stands still, unless it moved', () => {
    const tracker = new WatchTracker(30);
    expect(tracker.take()).toBeNull();
    tracker.seek(30.4);
    expect(tracker.take()).toBeNull();
    tracker.seek(45);
    expect(tracker.take()).toEqual({ deltaSeconds: 0, positionSeconds: 45 });
    expect(tracker.take()).toBeNull();
  });

  it('gives a report that never arrived back to the next one', () => {
    const tracker = new WatchTracker();
    for (const seconds of [0, 0.5, 1, 1.5, 2]) tracker.update(seconds);
    const lost = tracker.take();
    expect(lost).toEqual({ deltaSeconds: 2, positionSeconds: 2 });
    tracker.restore(lost ?? { deltaSeconds: 0, positionSeconds: 0 });
    expect(tracker.take()).toEqual({ deltaSeconds: 2, positionSeconds: 2 });
    for (const seconds of [2.5, 3]) tracker.update(seconds);
    tracker.restore({ deltaSeconds: 0, positionSeconds: 2 });
    expect(tracker.take()).toEqual({ deltaSeconds: 1, positionSeconds: 3 });
    expect(tracker.take()).toBeNull();
  });

  it('ignores times a player cannot tell', () => {
    const tracker = new WatchTracker();
    tracker.update(Number.NaN);
    tracker.seek(Number.POSITIVE_INFINITY);
    expect(tracker.take()).toBeNull();
  });
});

describe('resumeAt', () => {
  it('resumes at the saved position, from the start once the video was watched to its end', () => {
    expect(resumeAt(0, 600)).toBe(0);
    expect(resumeAt(370, 600)).toBe(370);
    expect(resumeAt(599, 600)).toBe(0);
    expect(resumeAt(600, 600)).toBe(0);
    expect(resumeAt(42, null)).toBe(42);
  });
});
