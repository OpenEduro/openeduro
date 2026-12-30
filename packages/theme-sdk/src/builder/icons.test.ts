import { describe, expect, it } from 'vitest';
import { ICON_NAMES, ICONS, iconName } from './icons';

// PLAN 1.10 (B2), ADR 0022: icons come from a fixed set of Lucide icons, rendered as SVG on the server.

describe('icons', () => {
  it('offers a fixed set, each a component', () => {
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(30);
    for (const name of ICON_NAMES) expect(ICONS[name]).toBeTruthy();
  });

  it('accepts only names of the set', () => {
    expect(iconName('check')).toBe('check');
    for (const other of ['Check', 'skull', 'constructor', '__proto__', 'toString', 42, null]) {
      expect(iconName(other)).toBeUndefined();
    }
  });
});
