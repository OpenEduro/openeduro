import { describe, expect, it } from 'vitest';
import { CLASS_LIMITS, blockClassIds, newClassId, sanitizeClasses, withClasses } from './classes';

// PLAN 1.10 (B4), ADR 0026: reusable classes. A page keeps its classes (a name and styles per device and state, as a
// block's); a block lists the ones it uses by id. A stored page is untrusted: only checked ids reach the HTML or CSS.

const px = (value: number) => ({ value, unit: 'px' as const });

describe('sanitizeClasses', () => {
  it('keeps valid classes with their checked styles, in order', () => {
    expect(
      sanitizeClasses([
        {
          id: 'brand',
          name: '  Marka  ',
          styles: { desktop: { normal: { fontSize: px(20), x: 1 } } },
        },
        { id: 'muted', name: 'Wyciszony', styles: {} },
      ]),
    ).toEqual([
      { id: 'brand', name: 'Marka', styles: { desktop: { normal: { fontSize: px(20) } } } },
      { id: 'muted', name: 'Wyciszony', styles: {} },
    ]);
  });

  it('drops a class with a wrong or repeated id, or without a name; cuts a long name', () => {
    expect(
      sanitizeClasses([
        { id: 'x"]{}body{', name: 'Zła', styles: {} },
        { id: 'ok', name: 'Pierwsza', styles: {} },
        { id: 'ok', name: 'Druga', styles: {} },
        { id: 'empty', name: '   ', styles: {} },
        { id: 'long', name: 'x'.repeat(100), styles: {} },
        'not a class',
      ]),
    ).toEqual([
      { id: 'ok', name: 'Pierwsza', styles: {} },
      { id: 'long', name: 'x'.repeat(CLASS_LIMITS.name), styles: {} },
    ]);
    expect(sanitizeClasses('x')).toEqual([]);
  });

  it('keeps no more classes than the limit', () => {
    const many = Array.from({ length: CLASS_LIMITS.classes + 10 }, (_, index) => ({
      id: `c${index}`,
      name: `Klasa ${index}`,
      styles: {},
    }));
    expect(sanitizeClasses(many)).toHaveLength(CLASS_LIMITS.classes);
  });
});

describe('a block’s classes', () => {
  it('keeps valid ids once, of known classes, within the limit', () => {
    const known = new Set(['brand', 'muted']);
    expect(blockClassIds(['brand', 'brand', 'gone', 'muted', 'x y', 7], known)).toEqual([
      'brand',
      'muted',
    ]);
    expect(blockClassIds(Array.from({ length: 40 }, (_, i) => `c${i}`))).toHaveLength(
      CLASS_LIMITS.perBlock,
    );
    expect(blockClassIds('brand')).toEqual([]);
  });

  it('adds the class names to a block’s own class, never anything else', () => {
    expect(withClasses('oe-heading', ['brand', 'x" onclick="a', 'muted'])).toBe(
      'oe-heading oe-class-brand oe-class-muted',
    );
    expect(withClasses('oe-text', undefined)).toBe('oe-text');
  });

  it('makes a new id no class has', () => {
    const id = newClassId(new Set(['a']));
    expect(id).toMatch(/^[a-z0-9]{1,16}$/);
    expect(blockClassIds([id])).toEqual([id]);
  });
});
