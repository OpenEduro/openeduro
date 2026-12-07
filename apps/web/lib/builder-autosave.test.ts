import { describe, expect, it } from 'vitest';
import { closeChoice } from './builder-autosave';

// The lesson content editor's X (PLAN 2.3c): it leaves only once everything typed is saved, and asks first when the
// last change was refused, as leaving then drops it.

describe('closeChoice (X of the content editor)', () => {
  it('leaves once everything is saved and nothing waits', () => {
    expect(closeChoice({ saved: true, pending: false, refused: false })).toBe('leave');
  });

  it('stays while a save failed or a change still waits, so nothing is lost', () => {
    expect(closeChoice({ saved: false, pending: true, refused: false })).toBe('stay');
    expect(closeChoice({ saved: true, pending: true, refused: false })).toBe('stay');
    expect(closeChoice({ saved: false, pending: false, refused: false })).toBe('stay');
  });

  it('asks first when the last change was refused: leaving drops it', () => {
    expect(closeChoice({ saved: true, pending: false, refused: true })).toBe('confirm');
    expect(closeChoice({ saved: false, pending: false, refused: true })).toBe('confirm');
  });
});
