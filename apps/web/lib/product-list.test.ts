import { describe, expect, it } from 'vitest';
import {
  NEW_ITEMS,
  PRODUCT_LIST_DEFAULTS,
  activeFilterCount,
  ariaSort,
  buyLink,
  catalogFilter,
  viewQuery,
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
      status: null,
      price: null,
      onSale: false,
      archived: false,
    });
    expect(
      productListParams({
        type: 'courses',
        sort: 'sales',
        dir: 'desc',
        page: '3',
        q: '  łagodny ',
      }),
    ).toEqual({
      ...PRODUCT_LIST_DEFAULTS,
      type: 'courses',
      sort: 'sales',
      dir: 'desc',
      page: 3,
      query: 'łagodny',
    });
  });

  it('reads the filters of ADR 0035: status, price, on sale now and the archive', () => {
    expect(
      productListParams({ status: 'live', price: 'leadMagnet', sale: '1', archived: '1' }),
    ).toEqual({
      ...PRODUCT_LIST_DEFAULTS,
      status: 'live',
      price: 'leadMagnet',
      onSale: true,
      archived: true,
    });
    expect(
      productListParams({ status: 'sold', price: 'cheap', sale: 'yes', archived: 'true' }),
    ).toEqual(PRODUCT_LIST_DEFAULTS);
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
      productListHref({
        ...PRODUCT_LIST_DEFAULTS,
        type: 'files',
        sort: 'price',
        dir: 'desc',
        page: 2,
        query: 'pdf ćwiczeń',
      }),
    ).toBe('/admin/products?type=files&q=pdf+%C4%87wicze%C5%84&sort=price&dir=desc&page=2');
    expect(
      productListHref({
        ...PRODUCT_LIST_DEFAULTS,
        status: 'draft',
        price: 'free',
        onSale: true,
        archived: true,
      }),
    ).toBe('/admin/products?status=draft&price=free&sale=1&archived=1');
  });

  it('reads back what it wrote', () => {
    const state = {
      ...PRODUCT_LIST_DEFAULTS,
      type: 'bundles' as const,
      status: 'retired' as const,
      onSale: true,
      query: 'pakiet',
      page: 4,
    };
    const params = Object.fromEntries(
      new URL(productListHref(state), 'https://x.test').searchParams,
    );
    expect(productListParams(params)).toEqual(state);
  });
});

describe('saved views', () => {
  it('stores the filters, search and sort of a view, never its page', () => {
    expect(viewQuery(PRODUCT_LIST_DEFAULTS)).toBe('');
    expect(
      viewQuery({ ...PRODUCT_LIST_DEFAULTS, price: 'paid', sort: 'sales', dir: 'desc', page: 3 }),
    ).toBe('price=paid&sort=sales&dir=desc');
  });

  it('counts the filters that narrow the list, for the "Filtry" button', () => {
    expect(activeFilterCount(PRODUCT_LIST_DEFAULTS)).toBe(0);
    expect(
      activeFilterCount({
        ...PRODUCT_LIST_DEFAULTS,
        status: 'live',
        onSale: true,
        archived: true,
        query: 'x',
      }),
    ).toBe(3);
  });

  it('gives the composition the filter, leaving out what is not set', () => {
    expect(catalogFilter(PRODUCT_LIST_DEFAULTS)).toEqual({ type: 'all', sort: 'name', dir: 'asc' });
    expect(
      catalogFilter({
        ...PRODUCT_LIST_DEFAULTS,
        query: 'a',
        status: 'hidden',
        price: 'free',
        onSale: true,
        archived: true,
      }),
    ).toEqual({
      type: 'all',
      sort: 'name',
      dir: 'asc',
      query: 'a',
      status: 'hidden',
      price: 'free',
      onSale: true,
      archived: true,
    });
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
  it('offers a course, a file, a bundle and meetings, each where it is created and under its limit', () => {
    expect(NEW_ITEMS).toEqual([
      { item: 'course', href: '/admin/courses/new', limit: 'course' },
      { item: 'file', href: '/admin/products/new?kind=file', limit: 'product' },
      { item: 'bundle', href: '/admin/products/new?kind=bundle', limit: 'product' },
      { item: 'meetings', href: '/admin/products/new?kind=meetings', limit: 'product' },
    ]);
  });
});

describe('links of a row', () => {
  it('builds the "Kup" link that puts the item in the cart, on the platform\'s own address', () => {
    expect(buyLink('https://anna.openeduro.app', { kind: 'product', slug: 'ebook-start' })).toBe(
      'https://anna.openeduro.app/checkout?add=product:ebook-start',
    );
    expect(buyLink('http://anna.localhost:3000', { kind: 'course', slug: 'kurs' })).toBe(
      'http://anna.localhost:3000/checkout?add=course:kurs',
    );
  });
});
