import { describe, expect, it } from 'vitest';
import {
  NEW_ITEMS,
  PRODUCT_LIST_DEFAULTS,
  ariaSort,
  nextSort,
  productListHref,
  productListParams,
  productTypeLabel,
} from './product-list';

describe('productListParams (the address of the panel "Produkty")', () => {
  it('reads the type, sort, direction, page and search, with defaults for what is missing', () => {
    expect(productListParams({})).toEqual(PRODUCT_LIST_DEFAULTS);
    expect(PRODUCT_LIST_DEFAULTS).toEqual({
      type: 'all',
      sort: 'name',
      dir: 'asc',
      page: 1,
      query: '',
    });
    expect(
      productListParams({
        type: 'courses',
        sort: 'sales',
        dir: 'desc',
        page: '3',
        q: '  łagodny ',
      }),
    ).toEqual({ type: 'courses', sort: 'sales', dir: 'desc', page: 3, query: 'łagodny' });
  });

  it('ignores values it does not know, repeated parameters and pages that are not whole', () => {
    expect(
      productListParams({ type: 'everything', sort: 'size', dir: 'up', page: '-2', q: ['a', 'b'] }),
    ).toEqual(PRODUCT_LIST_DEFAULTS);
    expect(productListParams({ page: '1.5' }).page).toBe(1);
    expect(productListParams({ page: 'abc' }).page).toBe(1);
    expect(productListParams({ type: ['files', 'bundles'] }).type).toBe('all');
  });
});

describe('productListHref', () => {
  it('keeps only what differs from the defaults', () => {
    expect(productListHref(PRODUCT_LIST_DEFAULTS)).toBe('/admin/products');
    expect(productListHref({ ...PRODUCT_LIST_DEFAULTS, type: 'courses' })).toBe(
      '/admin/products?type=courses',
    );
    expect(
      productListHref({ type: 'files', sort: 'price', dir: 'desc', page: 2, query: 'pdf ćwiczeń' }),
    ).toBe('/admin/products?type=files&q=pdf+%C4%87wicze%C5%84&sort=price&dir=desc&page=2');
  });
});

describe('sorting by a column', () => {
  it('turns the sorted column around, and starts another one in its natural direction', () => {
    const byName = { sort: 'name', dir: 'asc' } as const;
    expect(nextSort(byName, 'name')).toEqual({ sort: 'name', dir: 'desc' });
    expect(nextSort({ sort: 'name', dir: 'desc' }, 'name')).toEqual({ sort: 'name', dir: 'asc' });
    expect(nextSort(byName, 'type')).toEqual({ sort: 'type', dir: 'asc' });
    expect(nextSort(byName, 'status')).toEqual({ sort: 'status', dir: 'asc' });
    expect(nextSort(byName, 'price')).toEqual({ sort: 'price', dir: 'asc' });
    // Most sales and the newest first.
    expect(nextSort(byName, 'sales')).toEqual({ sort: 'sales', dir: 'desc' });
    expect(nextSort(byName, 'created')).toEqual({ sort: 'created', dir: 'desc' });
  });

  it('tells assistive technology which column is sorted, and which way', () => {
    expect(ariaSort({ sort: 'price', dir: 'asc' }, 'price')).toBe('ascending');
    expect(ariaSort({ sort: 'price', dir: 'desc' }, 'price')).toBe('descending');
    expect(ariaSort({ sort: 'price', dir: 'desc' }, 'name')).toBeUndefined();
  });
});

describe('row labels', () => {
  it('names the type of each row', () => {
    expect(productTypeLabel({ kind: 'course' })).toBe('course');
    expect(productTypeLabel({ kind: 'product', productKind: 'file' })).toBe('file');
    expect(productTypeLabel({ kind: 'product', productKind: 'bundle' })).toBe('bundle');
  });
});

describe('"+ Nowy"', () => {
  it('offers a course, a file and a bundle, each where it is created and under its limit', () => {
    expect(NEW_ITEMS).toEqual([
      { item: 'course', href: '/admin/courses/new', limit: 'course' },
      { item: 'file', href: '/admin/products/new?kind=file', limit: 'product' },
      { item: 'bundle', href: '/admin/products/new?kind=bundle', limit: 'product' },
    ]);
  });
});
