import { describe, expect, it } from 'vitest';
import { UploadFailed, retryable } from './upload';

describe('retryable (parts of a stored video)', () => {
  it('tries a failed or stalled transfer again', () => {
    expect(retryable(new UploadFailed())).toBe(true);
  });

  it('stops at the page’s own abort and at a refusal of the server', () => {
    expect(retryable(new UploadFailed(true))).toBe(false);
    expect(retryable(new Error('notUploaded'))).toBe(false);
    expect(retryable('refused')).toBe(false);
  });
});
