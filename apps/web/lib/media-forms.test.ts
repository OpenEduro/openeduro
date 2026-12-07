import { CourseError } from '@openeduro/courses';
import { FileError } from '@openeduro/files';
import { multipartPartSize } from '@openeduro/files/rules';
import { UsageLimitReached } from '@openeduro/platform';
import { VIDEO_SETTINGS_SCHEMA, VideoError } from '@openeduro/video';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  bunnyWebhookUrl,
  failureCode,
  fileProblem,
  formatBytes,
  formatDuration,
  mediaNotice,
  partsToSend,
  transferEnd,
  typeList,
  videoProblem,
  videoSettingsErrors,
  videoSettingsFailure,
  videoSettingsPayload,
  videoSettingsValues,
  watchPeriod,
  type VideoSettingsValues,
} from './media-forms';

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe('formatBytes (mockup LessonEditor: "1,9 GB z 4,1 GB", "1,2 MB")', () => {
  it('shows one decimal in the largest fitting unit, in the user’s language', () => {
    expect(formatBytes(1.9 * GB, 'pl')).toBe('1,9 GB');
    expect(formatBytes(4.1 * GB, 'pl')).toBe('4,1 GB');
    expect(formatBytes(1.2 * MB, 'pl')).toBe('1,2 MB');
    expect(formatBytes(1.2 * MB, 'en')).toBe('1.2 MB');
    expect(formatBytes(100 * MB, 'pl')).toBe('100 MB');
    expect(formatBytes(2048, 'pl')).toBe('2 kB');
    expect(formatBytes(512, 'pl')).toBe('512 B');
  });
});

describe('formatDuration (mockup LessonEditor: "14:32")', () => {
  it('shows minutes and seconds, and hours when there are any', () => {
    expect(formatDuration(872)).toBe('14:32');
    expect(formatDuration(2)).toBe('0:02');
    expect(formatDuration(1.6)).toBe('0:02');
    expect(formatDuration(3723)).toBe('1:02:03');
  });
});

describe('typeList', () => {
  it('lists extensions as people know them', () => {
    expect(typeList(['mp4', 'mov', 'webm'])).toBe('MP4, MOV, WebM');
    expect(typeList(['pdf', 'docx'])).toBe('PDF, DOCX');
  });
});

describe('fileProblem and videoProblem (checked again by the modules)', () => {
  it('accepts an allowed type within the limit', () => {
    expect(fileProblem('attachment', { name: 'karta-pracy.pdf', size: 1.2 * MB })).toBeNull();
    expect(fileProblem('audio', { name: 'Nagranie.MP3', size: 400 * MB })).toBeNull();
    expect(videoProblem('storage', { name: 'lekcja.mp4', size: 4 * GB })).toBeNull();
    expect(videoProblem('bunny', { name: 'lekcja.mov', size: 4 * GB })).toBeNull();
  });

  it('refuses another type, an empty file and one above the limit', () => {
    expect(fileProblem('attachment', { name: 'prezentacja.key', size: MB })).toBe('invalidType');
    expect(fileProblem('attachment', { name: 'bez-rozszerzenia', size: MB })).toBe('invalidType');
    expect(fileProblem('attachment', { name: 'duzy.zip', size: 101 * MB })).toBe('tooLarge');
    expect(fileProblem('logo', { name: 'logo.png', size: 0 })).toBe('empty');
    expect(videoProblem('storage', { name: 'lekcja.mov', size: GB })).toBe('invalidType');
    expect(videoProblem('bunny', { name: 'lekcja.mp4', size: 21 * GB })).toBe('tooLarge');
  });
});

describe('partsToSend (multipart uploads of stored videos)', () => {
  it('splits a file into parts of the size the server signs, the last one holding the rest', () => {
    const size = 20 * MB;
    const part = multipartPartSize(size);
    const { done, todo } = partsToSend(size, []);
    expect(done).toEqual([]);
    expect(todo).toEqual([
      { partNumber: 1, start: 0, end: part },
      { partNumber: 2, start: part, end: 2 * part },
      { partNumber: 3, start: 2 * part, end: size },
    ]);
  });

  it('sends a small file as one part', () => {
    expect(partsToSend(3471, []).todo).toEqual([{ partNumber: 1, start: 0, end: 3471 }]);
  });

  it('keeps the parts storage already has in full, so an upload resumes', () => {
    const size = 20 * MB;
    const part = multipartPartSize(size);
    const { done, todo } = partsToSend(size, [
      { partNumber: 1, size: part, etag: '"a"' },
      { partNumber: 2, size: 10, etag: '"partial"' },
    ]);
    expect(done).toEqual([{ partNumber: 1, etag: '"a"' }]);
    expect(todo.map((each) => each.partNumber)).toEqual([2, 3]);
  });
});

describe('mediaNotice', () => {
  it('names the refusals of the files, video and courses modules', () => {
    expect(mediaNotice(new FileError('invalid-type'))).toBe('invalidType');
    expect(mediaNotice(new FileError('too-large'))).toBe('tooLarge');
    expect(mediaNotice(new FileError('invalid-file'))).toBe('invalidFile');
    expect(mediaNotice(new FileError('not-uploaded'))).toBe('notUploaded');
    expect(mediaNotice(new FileError('invalid-part'))).toBe('notUploaded');
    expect(mediaNotice(new FileError('not-found'))).toBe('notFound');
    expect(mediaNotice(new VideoError('invalid-type'))).toBe('invalidType');
    expect(mediaNotice(new VideoError('no-account'))).toBe('noAccount');
    expect(mediaNotice(new VideoError('bunny-unreachable'))).toBe('bunnyUnreachable');
    expect(mediaNotice(new VideoError('not-uploading'))).toBe('notFound');
    expect(mediaNotice(new VideoError('not-uploaded'))).toBe('notUploaded');
    expect(mediaNotice(new CourseError('too-many-files'))).toBe('tooManyFiles');
    expect(mediaNotice(new CourseError('invalid-media'))).toBe('notFound');
    // A lesson's image that is not a ready image (PLAN 2.3c).
    expect(mediaNotice(new CourseError('invalid-image'))).toBe('invalidFile');
    expect(mediaNotice(new UsageLimitReached({ kind: 'file', amount: 1 }, 10, 10))).toBe(
      'limitReached',
    );
  });

  it('calls anything else unexpected', () => {
    expect(mediaNotice(new Error('boom'))).toBe('unexpected');
    expect(mediaNotice('boom')).toBe('unexpected');
  });
});

describe('transferEnd', () => {
  it('tells a finished, a cancelled and a failed transfer apart', () => {
    expect(transferEnd({ ok: true })).toBe('done');
    expect(transferEnd({ ok: false, notice: 'cancelled' })).toBe('cancelled');
    expect(transferEnd({ ok: false, notice: 'uploadFailed' })).toBe('failed');
    expect(transferEnd({ ok: false, notice: 'invalidFile' })).toBe('failed');
  });
});

describe('failureCode (mockup LessonEditor: the failed state)', () => {
  it('shows only codes it knows, numeric ones by name', () => {
    expect(failureCode('OriginalCorrupted')).toBe('OriginalCorrupted');
    expect(failureCode('7')).toBe('OriginalCorrupted');
    expect(failureCode('UploadFailed')).toBe('UploadFailed');
    expect(failureCode('<script>')).toBeNull();
    expect(failureCode(null)).toBeNull();
  });
});

const BUNNY: VideoSettingsValues = {
  provider: 'bunny',
  libraryId: '123456',
  cdnHost: 'vz-abc123.b-cdn.net',
  apiKey: 'a'.repeat(36),
  readOnlyKey: 'b'.repeat(36),
  tokenKey: 'c'.repeat(36),
};

describe('videoSettingsErrors (mockup SettingsVideo)', () => {
  it('needs nothing for the installation’s storage', () => {
    expect(videoSettingsErrors({ ...BUNNY, provider: 'storage', libraryId: 'x' }, false)).toEqual(
      {},
    );
  });

  it('accepts a complete Bunny library', () => {
    expect(videoSettingsErrors(BUNNY, false)).toEqual({});
  });

  it('checks the library id and the CDN host by their patterns', () => {
    expect(videoSettingsErrors({ ...BUNNY, libraryId: '', cdnHost: '' }, false)).toEqual({
      libraryId: { key: 'required' },
      cdnHost: { key: 'required' },
    });
    expect(
      videoSettingsErrors({ ...BUNNY, libraryId: '12', cdnHost: 'cdn.example.com' }, false),
    ).toEqual({ libraryId: { key: 'libraryId' }, cdnHost: { key: 'cdnHost' } });
    expect(videoSettingsErrors({ ...BUNNY, cdnHost: ' VZ-ABC.b-cdn.net ' }, false)).toEqual({});
  });

  it('asks for each key until they are saved, and checks the length of typed ones', () => {
    const empty = { ...BUNNY, apiKey: '', readOnlyKey: ' ', tokenKey: '' };
    expect(videoSettingsErrors(empty, false)).toEqual({
      apiKey: { key: 'apiKeyRequired' },
      readOnlyKey: { key: 'readOnlyKeyRequired' },
      tokenKey: { key: 'tokenKeyRequired' },
    });
    expect(videoSettingsErrors(empty, true)).toEqual({});
    expect(videoSettingsErrors({ ...BUNNY, apiKey: 'short' }, true)).toEqual({
      apiKey: { key: 'minLength', values: { min: 30 } },
    });
    expect(videoSettingsErrors({ ...BUNNY, tokenKey: 'k'.repeat(201) }, true)).toEqual({
      tokenKey: { key: 'maxLength', values: { max: 200, count: 201 } },
    });
  });
});

describe('videoSettingsPayload and videoSettingsValues', () => {
  it('sends what the module accepts', () => {
    const storage = videoSettingsPayload({ ...BUNNY, provider: 'storage' });
    expect(storage).toEqual({ provider: 'storage' });
    const bunny = videoSettingsPayload({ ...BUNNY, cdnHost: ' VZ-ABC123.b-cdn.net ' });
    expect(bunny).toEqual({ ...BUNNY, cdnHost: 'vz-abc123.b-cdn.net' });
    expect(VIDEO_SETTINGS_SCHEMA.safeParse(bunny).success).toBe(true);
    expect(VIDEO_SETTINGS_SCHEMA.safeParse(storage).success).toBe(true);
  });

  it('starts from the saved settings, never with keys', () => {
    expect(videoSettingsValues({ provider: 'storage', bunny: null })).toEqual({
      provider: 'storage',
      libraryId: '',
      cdnHost: '',
      apiKey: '',
      readOnlyKey: '',
      tokenKey: '',
    });
    expect(
      videoSettingsValues({
        provider: 'bunny',
        bunny: { libraryId: '123456', cdnHost: 'vz-abc123.b-cdn.net', hasKeys: true },
      }),
    ).toEqual({ ...BUNNY, apiKey: '', readOnlyKey: '', tokenKey: '' });
  });
});

describe('videoSettingsFailure', () => {
  it('puts refusals that name a field under it', () => {
    expect(videoSettingsFailure(new VideoError('keys-required', ['apiKey', 'tokenKey']))).toEqual({
      kind: 'fields',
      fields: { apiKey: { key: 'apiKeyRequired' }, tokenKey: { key: 'tokenKeyRequired' } },
    });
    expect(videoSettingsFailure(new VideoError('library-in-use'))).toEqual({
      kind: 'fields',
      fields: { libraryId: { key: 'libraryInUse' } },
    });
    const zod = z.object({ cdnHost: z.string().min(3) }).safeParse({ cdnHost: '' }).error;
    expect(videoSettingsFailure(zod)).toEqual({
      kind: 'fields',
      fields: { cdnHost: { key: 'invalid' } },
    });
  });

  it('shows Bunny’s answers above the form', () => {
    expect(videoSettingsFailure(new VideoError('bunny-rejected'))).toEqual({
      kind: 'notice',
      notice: 'bunnyRejected',
    });
    expect(videoSettingsFailure(new VideoError('bunny-unreachable'))).toEqual({
      kind: 'notice',
      notice: 'bunnyUnreachable',
    });
    expect(videoSettingsFailure(new Error('boom'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
  });
});

describe('bunnyWebhookUrl', () => {
  it('is the platform’s webhook address on the app’s origin', () => {
    expect(
      bunnyWebhookUrl('https://app.example.com/some/path', '0b0f3a0e-4f7e-4b8e-9a51-6f1d2c3b4a5d'),
    ).toBe('https://app.example.com/api/webhooks/video/bunny/0b0f3a0e-4f7e-4b8e-9a51-6f1d2c3b4a5d');
  });
});

describe('watchPeriod', () => {
  it('is the current calendar month (UTC) until now', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    expect(watchPeriod(now)).toEqual({
      from: new Date('2026-12-01T00:00:00Z'),
      to: now,
      month: 12,
    });
  });
});
