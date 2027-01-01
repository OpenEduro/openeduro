import { CourseError } from '@openeduro/courses';
import { UsageLimitReached } from '@openeduro/platform';
import { ProductError } from '@openeduro/products';
import { EmptyAssignmentsError } from '@openeduro/assignments';
import { EmptyQuizzesError } from '@openeduro/quizzes';
import { describe, expect, it } from 'vitest';
import {
  catalogCsv,
  copyTitle,
  listFailure,
  onlySelected,
  settle,
  type CatalogCsvLabels,
} from './product-list-actions';

// ADR 0035: what the list's row menu, bulk bar, saved views and CSV export show.
describe('listFailure', () => {
  it('names the refusals the creator can act on', () => {
    expect(listFailure(new ProductError('not-found'))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(listFailure(new CourseError('not-found'))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(listFailure(new ProductError('not-ready'))).toEqual({
      kind: 'notice',
      notice: 'notReady',
    });
    expect(listFailure(new CourseError('no-lessons'))).toEqual({
      kind: 'notice',
      notice: 'noLessons',
    });
    expect(listFailure(new CourseError('empty-text-lessons'))).toEqual({
      kind: 'notice',
      notice: 'emptyLessons',
    });
    expect(listFailure(new EmptyQuizzesError([]))).toEqual({
      kind: 'notice',
      notice: 'emptyQuizzes',
    });
    expect(listFailure(new EmptyAssignmentsError([]))).toEqual({
      kind: 'notice',
      notice: 'emptyAssignments',
    });
    expect(listFailure(new ProductError('too-many-views'))).toEqual({
      kind: 'notice',
      notice: 'tooManyViews',
    });
    expect(listFailure(new ProductError('in-bundle'))).toEqual({
      kind: 'notice',
      notice: 'inBundle',
    });
    expect(listFailure(new CourseError('slug-taken'))).toEqual({
      kind: 'notice',
      notice: 'slugTaken',
    });
    expect(listFailure(new UsageLimitReached({ kind: 'product', amount: 1 }, 25, 25))).toEqual({
      kind: 'limit',
      used: 25,
      limit: 25,
    });
  });

  it('keeps anything else generic', () => {
    expect(listFailure(new Error('db down'))).toEqual({ kind: 'notice', notice: 'unexpected' });
    expect(listFailure(new ProductError('wrong-kind'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
    expect(listFailure('nope')).toEqual({ kind: 'notice', notice: 'unexpected' });
  });
});

describe('copyTitle', () => {
  it('adds the suffix, shortening a long title so the copy still fits', () => {
    expect(copyTitle('Ebook', '(kopia)')).toBe('Ebook (kopia)');
    const long = 'a'.repeat(120);
    const copy = copyTitle(long, '(kopia)');
    expect(copy).toHaveLength(120);
    expect(copy.endsWith('… (kopia)')).toBe(true);
  });
});

describe('catalogCsv', () => {
  const labels: CatalogCsvLabels = {
    header: [
      'Nazwa',
      'Typ',
      'Status',
      'Cena',
      'Waluta',
      'Sprzedaż',
      'W sprzedaży',
      'Adres',
      'Dodano',
    ],
    type: (row) => (row.kind === 'course' ? 'Kurs' : 'Plik'),
    status: () => 'Aktywny',
    yes: 'tak',
    no: 'nie',
  };

  it('writes a header and one line per row, amounts in major units and dates as ISO days', () => {
    const csv = catalogCsv(
      [
        {
          kind: 'product',
          title: '=SUM(A1)',
          slug: 'ebook',
          price: { amount: 4900, currency: 'PLN' },
          sales: 3,
          forSale: true,
          createdAt: new Date('2026-12-01T23:30:00Z'),
        },
        {
          kind: 'course',
          title: 'Kurs, start',
          slug: 'kurs',
          price: null,
          sales: 0,
          forSale: false,
          createdAt: new Date('2026-11-02T08:00:00Z'),
        },
      ],
      labels,
      'Europe/Warsaw',
    );
    expect(csv.split('\r\n')).toEqual([
      '﻿Nazwa,Typ,Status,Cena,Waluta,Sprzedaż,W sprzedaży,Adres,Dodano',
      "'=SUM(A1),Plik,Aktywny,49.00,PLN,3,tak,ebook,2026-12-02",
      '"Kurs, start",Kurs,Aktywny,,,0,nie,kurs,2026-11-02',
      '',
    ]);
  });
});

describe('onlySelected', () => {
  const rows = [
    { kind: 'course' as const, id: 'a' },
    { kind: 'product' as const, id: 'a' },
    { kind: 'product' as const, id: 'b' },
  ];

  it('keeps every row without a selection', () => {
    expect(onlySelected(rows, undefined)).toEqual(rows);
    expect(onlySelected(rows, '')).toEqual(rows);
  });

  it('keeps the selected rows, telling a course from a product with the same id', () => {
    expect(onlySelected(rows, 'product:a,product:b')).toEqual(rows.slice(1));
    expect(onlySelected(rows, 'course:a')).toEqual([rows[0]]);
  });

  it('keeps nothing for keys that match no row', () => {
    expect(onlySelected(rows, 'product:zzz,nonsense')).toEqual([]);
  });
});

describe('settle', () => {
  it('passes an answer through', async () => {
    await expect(settle(Promise.resolve({ ok: true as const, value: 3 }))).resolves.toEqual({
      ok: true,
      value: 3,
    });
  });

  it('turns a failed call (network, an expired action) into the generic notice', async () => {
    await expect(settle(Promise.reject(new Error('Failed to fetch')))).resolves.toEqual({
      ok: false,
      failure: { kind: 'notice', notice: 'unexpected' },
    });
  });
});
