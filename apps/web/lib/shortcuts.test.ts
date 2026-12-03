import { describe, expect, it } from 'vitest';
import { isTypingTarget, shortcutsEnabled } from './shortcuts';

describe('shortcutsEnabled', () => {
  it('is on unless the user turned it off on the account screen', () => {
    expect(shortcutsEnabled(undefined)).toBe(true);
    expect(shortcutsEnabled('on')).toBe(true);
    expect(shortcutsEnabled('off')).toBe(false);
  });
});

describe('isTypingTarget', () => {
  it('lets fields keep the slash', () => {
    expect(isTypingTarget({ tagName: 'INPUT', isContentEditable: false })).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA', isContentEditable: false })).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT', isContentEditable: false })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('takes the slash anywhere else', () => {
    expect(isTypingTarget({ tagName: 'BUTTON', isContentEditable: false })).toBe(false);
    expect(isTypingTarget({ tagName: 'BODY', isContentEditable: false })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
