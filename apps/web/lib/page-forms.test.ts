import { describe, expect, it } from 'vitest';
import {
  newPageErrors,
  newPageName,
  itemValue,
  newPagePayload,
  pageFailure,
  pageItemOf,
  pageSettingsErrors,
  pageSettingsPayload,
  pageUrl,
  sameJson,
  savedAgo,
} from './page-forms';

const named = (name: string, fields: Record<string, unknown>) =>
  Object.assign(new Error(name), { name, ...fields });

describe('page forms (mockups PagesList, Builder; PLAN 4)', () => {
  it('checks a new page’s name and address as the module will', () => {
    expect(newPageErrors({ name: '', path: '', template: 'blank', item: '' })).toEqual({
      name: { key: 'required' },
      path: { key: 'required' },
    });
    expect(newPageErrors({ name: 'x', path: '/O mnie', template: 'blank', item: '' })).toEqual({
      name: { key: 'minLength', values: { min: 2 } },
      path: { key: 'pathFormat' },
    });
    expect(newPageErrors({ name: 'O mnie', path: 'admin/x', template: 'blank', item: '' })).toEqual(
      {
        path: { key: 'pathReserved', values: {} },
      },
    );
    expect(newPageErrors({ name: 'O mnie', path: '/', template: 'about', item: '' })).toEqual({});
    expect(pageSettingsErrors({ name: 'a'.repeat(121), path: 'o-mnie' })).toEqual({
      name: { key: 'maxLength', values: { max: 120, count: 121 } },
    });
  });

  it('sends the trimmed name, the address with its slash and the platform’s language', () => {
    expect(
      newPagePayload({ name: ' Ebook ', path: 'ebook/', template: 'sales', item: '' }, 'en'),
    ).toEqual({
      name: 'Ebook',
      path: '/ebook',
      item: null,
      template: 'sales',
      language: 'en',
    });
  });

  it('turns the module’s refusals into what the screens show', () => {
    expect(pageFailure(named('PageError', { code: 'path-taken' }))).toEqual({
      kind: 'fields',
      fields: { path: { key: 'pathTaken' } },
    });
    expect(pageFailure(named('PageError', { code: 'conflict' }))).toEqual({
      kind: 'notice',
      notice: 'conflict',
    });
    expect(pageFailure(named('PageError', { code: 'not-found' }))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(pageFailure(named('UsageLimitReached', { used: 9, limit: 9 }))).toEqual({
      kind: 'limit',
      used: 9,
      limit: 9,
    });
    expect(pageFailure(new Error('boom'))).toEqual({ kind: 'notice', notice: 'unexpected' });
  });

  it('builds a page’s public address on the platform’s domain', () => {
    expect(pageUrl('akademia.localhost:3000', '/o-mnie', 'http')).toBe(
      'http://akademia.localhost:3000/o-mnie',
    );
    expect(pageUrl('akademia.example.com', '/', 'https')).toBe('https://akademia.example.com/');
  });

  it('says how long ago the draft was saved, in whole units', () => {
    const now = new Date('2026-12-04T12:00:00Z');
    expect(savedAgo(new Date('2026-12-04T11:59:48Z'), now)).toEqual({ value: -12, unit: 'second' });
    expect(savedAgo(new Date('2026-12-04T11:57:00Z'), now)).toEqual({ value: -3, unit: 'minute' });
    expect(savedAgo(new Date('2026-12-04T09:00:00Z'), now)).toEqual({ value: -3, unit: 'hour' });
    expect(savedAgo(new Date('2026-12-01T12:00:00Z'), now)).toEqual({ value: -3, unit: 'day' });
  });
});

describe('newPageName (the address follows the name)', () => {
  const NEW_PAGE = { name: '', path: '', template: 'sales', item: '' };

  it('fills an empty address from the name', () => {
    expect(newPageName(NEW_PAGE, 'Pewność siebie')).toEqual({
      ...NEW_PAGE,
      name: 'Pewność siebie',
      path: '/pewnosc-siebie',
    });
  });

  it('keeps following while the address is still the one built from the name', () => {
    const typed = { ...NEW_PAGE, name: 'Pewność', path: '/pewnosc' };
    expect(newPageName(typed, 'Pewność siebie').path).toBe('/pewnosc-siebie');
    expect(newPageName(typed, '').path).toBe('');
  });

  it('keeps an address the creator typed', () => {
    const typed = { ...NEW_PAGE, name: 'Pewność', path: '/kursy/pewnosc' };
    expect(newPageName(typed, 'Pewność siebie')).toEqual({ ...typed, name: 'Pewność siebie' });
    expect(newPageName({ ...typed, path: '/' }, 'Strona główna').path).toBe('/');
  });
});

describe('sameJson', () => {
  it('compares JSON values whatever the order of their keys, as the database keeps them', () => {
    expect(
      sameJson({ a: 1, b: [1, { c: 'x', d: null }] }, { b: [1, { d: null, c: 'x' }], a: 1 }),
    ).toBe(true);
    expect(sameJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameJson({ a: '1' }, { a: 1 })).toBe(false);
  });
});

describe('what a page sells (ADR 0043)', () => {
  const id = '0b8f6f1e-5c1a-4c39-9a52-3f1d2c7a9e10';
  const values = { name: 'Nawyki', path: '/nawyki', item: `course:${id}` };

  it('reads the chosen course or product, and nothing from any other text', () => {
    expect(pageItemOf(`product:${id}`)).toEqual({ kind: 'product', id });
    expect(itemValue({ kind: 'product', id })).toBe(`product:${id}`);
    for (const text of ['', 'course', 'course:', `file:${id}`, 'constructor:x']) {
      expect(pageItemOf(text), text).toBeNull();
    }
  });

  it('sends it with the settings, and with a new page only for the sales template', () => {
    expect(pageSettingsPayload(values).item).toEqual({ kind: 'course', id });
    expect(pageSettingsPayload({ ...values, item: '' }).item).toBeNull();
    expect(newPagePayload({ ...values, template: 'sales' }, 'pl').item).toEqual({
      kind: 'course',
      id,
    });
    expect(newPagePayload({ ...values, template: 'signup' }, 'pl').item).toEqual({
      kind: 'course',
      id,
    });
    expect(newPagePayload({ ...values, template: 'about' }, 'pl').item).toBeNull();
  });

  it('shows a refused item under its field', () => {
    const refusal = (code: string) =>
      pageFailure(Object.assign(new Error('x'), { name: 'PageError', code }));
    expect(refusal('item-taken')).toEqual({
      kind: 'fields',
      fields: { item: { key: 'itemTaken' } },
    });
    expect(refusal('invalid-item')).toEqual({
      kind: 'fields',
      fields: { item: { key: 'itemGone' } },
    });
  });
});
