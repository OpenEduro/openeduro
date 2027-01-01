import { AssignmentError, GRADE_SCHEMA, SAVE_ASSIGNMENT_SCHEMA } from '@openeduro/assignments';
import { describe, expect, it } from 'vitest';
import {
  assignmentDraft,
  assignmentErrors,
  assignmentPayload,
  deviceProblem,
  gradeErrors,
  gradePayload,
  gradeResult,
  isOutdated,
  recordingName,
  nearLimit,
  recordingType,
  toggled,
  workErrors,
  workRefusal,
  workResult,
  type AssignmentDraft,
} from './assignment-forms';

const INSTRUCTIONS = 'Nagraj dwuminutową wypowiedź o swoim sukcesie.';
const draft = (changes: Partial<AssignmentDraft> = {}): AssignmentDraft => ({
  ...assignmentDraft(null),
  instructions: INSTRUCTIONS,
  ...changes,
});

describe('the assignment editor (mockup AssignmentEditor)', () => {
  it('starts with the usual settings and saves what the module accepts', () => {
    const value = draft({ due: 'days', dueDays: '7' });
    expect(assignmentErrors(value)).toEqual({});
    const saved = SAVE_ASSIGNMENT_SCHEMA.parse({ revision: 0, ...assignmentPayload(value) });
    expect(saved).toMatchObject({ points: 10, pass: 6, dueDays: 7, attempts: 2, notify: true });
    const { revision, ...settings } = saved;
    const again = assignmentDraft({ courseId: '', lessonId: '', revision, settings });
    expect(assignmentPayload(again)).toEqual(assignmentPayload(value));
  });

  it('names what is wrong in each field', () => {
    expect(assignmentErrors(assignmentDraft(null))).toEqual({ instructions: { key: 'required' } });
    expect(
      assignmentErrors(
        draft({
          instructions: 'Za krótko',
          forms: ['file'],
          formats: [],
          megabytes: '2049',
          points: '0',
          pass: 'x',
          due: 'days',
          dueDays: '91',
          attempts: '6',
        }),
      ),
    ).toEqual({
      instructions: { key: 'minLength', values: { min: 20 } },
      formats: { own: 'chooseFormat' },
      megabytes: { key: 'valueMax', values: { max: 2048 } },
      points: { key: 'valueMin', values: { min: 1 } },
      pass: { key: 'number' },
      dueDays: { key: 'daysMax', values: { max: 90 } },
      attempts: { key: 'valueMax', values: { max: 5 } },
    });
    expect(assignmentErrors(draft({ forms: [] }))).toEqual({ forms: { own: 'chooseForm' } });
    expect(assignmentErrors(draft({ points: '5', pass: '6' }))).toEqual({
      pass: { own: 'passAbovePoints' },
    });
  });

  it('does not ask for a size when only text is handed in', () => {
    const value = draft({ forms: ['text'], megabytes: '' });
    expect(assignmentErrors(value)).toEqual({});
    expect(assignmentPayload(value).megabytes).toBe(500);
  });

  it('adds and removes a choice', () => {
    expect(toggled(['file'], 'text', true)).toEqual(['file', 'text']);
    expect(toggled(['file', 'text'], 'file', false)).toEqual(['text']);
  });
});

describe("the student's screen (mockup StudentAssignment)", () => {
  const empty = { text: '', message: '' };

  it('needs a file or a text, and waits for a file on its way', () => {
    const forms = ['file', 'text'] as const;
    expect(workErrors(empty, { forms, file: 'none' })).toEqual({ work: { own: 'noWork' } });
    expect(workErrors(empty, { forms, file: 'ready' })).toEqual({});
    expect(workErrors({ ...empty, text: 'Plan' }, { forms, file: 'none' })).toEqual({});
    expect(workErrors({ ...empty, text: 'Plan' }, { forms, file: 'uploading' })).toEqual({
      work: { own: 'uploading' },
    });
    expect(workErrors({ ...empty, text: 'Plan' }, { forms, file: 'recording' })).toEqual({
      work: { own: 'recordingOpen' },
    });
  });

  it('asks for the text itself when only that is handed in, and limits what is written', () => {
    expect(workErrors(empty, { forms: ['text'], file: 'none' })).toEqual({
      text: { key: 'required' },
    });
    const long = { text: 'x'.repeat(3001), message: 'x'.repeat(501) };
    expect(workErrors(long, { forms: ['text'], file: 'none' })).toEqual({
      text: { key: 'maxLength', values: { max: 3000, count: 3001 } },
      message: { key: 'maxLength', values: { max: 500, count: 501 } },
    });
  });

  it('tells returned work from the last attempt that was not enough', () => {
    expect(workResult('returned', 1)).toBe('returned');
    expect(workResult('returned', 0)).toBe('failed');
    expect(workResult('passed', 0)).toBe('passed');
    expect(workResult('waiting', 0)).toBe('waiting');
  });

  it('knows the modules’ refusals', () => {
    const named = (name: string) => Object.assign(new Error('x'), { name });
    expect(workRefusal(new AssignmentError('too-many'))).toBe('too-many');
    expect(workRefusal(named('UsageLimitReached'))).toBe('limit-reached');
    expect(workRefusal(named('FileError'))).toBe('upload-failed');
    expect(workRefusal(new Error('x'))).toBe('unexpected');
    expect(isOutdated('waiting')).toBe(true);
    expect(isOutdated('too-many')).toBe(false);
  });
});

describe('recording in the browser', () => {
  it('stops while the pieces still to come fit in the limit', () => {
    expect(nearLimit(500, 200, 1000)).toBe(false);
    expect(nearLimit(600, 200, 1000)).toBe(true);
    expect(nearLimit(960, 1, 1000)).toBe(false);
    expect(nearLimit(970, 0, 1000)).toBe(true);
  });

  it('prefers MP4 and falls back to WebM', () => {
    expect(recordingType('video', () => true)?.extension).toBe('mp4');
    expect(recordingType('audio', () => true)?.extension).toBe('m4a');
    expect(recordingType('video', (mime) => mime.includes('webm'))?.extension).toBe('webm');
    expect(recordingType('audio', () => false)).toBeUndefined();
  });

  it('names the file by its time', () => {
    expect(recordingName('nagranie', 'webm', new Date(2027, 0, 9, 8, 5))).toBe(
      'nagranie-2027-01-09-0805.webm',
    );
  });

  it('says why a device did not start', () => {
    expect(deviceProblem('NotAllowedError')).toBe('denied');
    expect(deviceProblem('NotFoundError')).toBe('missing');
    expect(deviceProblem('NotReadableError')).toBe('busy');
    expect(deviceProblem('TypeError')).toBe('failed');
  });
});

describe('grading (mockup Grading)', () => {
  const work = { points: 10, pass: 6, status: 'waiting' as const };

  it('derives the decision from the points', () => {
    expect(gradeResult('6', { ...work, attemptsLeft: 1 })).toBe('passed');
    expect(gradeResult('5', { ...work, attemptsLeft: 1 })).toBe('returned');
    expect(gradeResult('5', { ...work, attemptsLeft: 0 })).toBe('failed');
    expect(gradeResult('', { ...work, attemptsLeft: 1 })).toBeNull();
    expect(gradeResult('11', { ...work, attemptsLeft: 1 })).toBeNull();
  });

  it('wants a comment below the threshold, and keeps what was passed', () => {
    expect(gradeErrors({ score: '', comment: '' }, work)).toEqual({ score: { key: 'required' } });
    expect(gradeErrors({ score: '11', comment: '' }, work)).toEqual({
      score: { key: 'valueMax', values: { max: 10 } },
    });
    expect(gradeErrors({ score: '4', comment: 'Popraw' }, work)).toEqual({
      comment: { own: 'commentShort', values: { min: 10 } },
    });
    expect(gradeErrors({ score: '8', comment: '' }, work)).toEqual({});
    const passed = { ...work, status: 'passed' as const };
    expect(gradeErrors({ score: '4', comment: 'Dodaj liczby.' }, passed)).toEqual({
      score: { own: 'keepPassed', values: { pass: 6 } },
    });
    expect(GRADE_SCHEMA.parse(gradePayload({ score: ' 8 ', comment: ' Super ' }))).toEqual({
      score: 8,
      comment: 'Super',
    });
  });
});
