import type { StorefrontItem } from '@openeduro/app';
import { describe, expect, it } from 'vitest';
import {
  bookingStructuredData,
  itemDescription,
  itemMetadata,
  itemStructuredData,
  storeStructuredData,
} from './store-seo';

const site = { origin: 'https://anna.example.com', name: 'Akademia Anny', mediaBase: '/media/t1' };
const item: StorefrontItem = {
  kind: 'course',
  id: 'c1',
  title: 'Nawyki',
  slug: 'nawyki',
  path: '/courses/nawyki',
  coverFileId: 'f1',
  price: { amount: 49_700, currency: 'PLN', compareAt: null, installments: null, until: null },
  description: null,
  longDescription: '<p>Praktyczny <strong>kurs</strong>.</p>',
  language: 'pl',
  hidden: false,
  accessDays: null,
  modules: [],
  contents: [],
};

describe('search engines and the booking page (ADR 0058)', () => {
  it('lists each meeting as a service at its own address with its price', () => {
    const types = [
      { name: 'Konsultacja', slug: 'konsultacja', price: { amount: 35_000, currency: 'PLN' } },
    ];
    expect(bookingStructuredData(site, types)['@graph']).toEqual([
      expect.objectContaining({
        '@type': 'Service',
        url: 'https://anna.example.com/booking/konsultacja',
        offers: expect.objectContaining({ price: '350.00', priceCurrency: 'PLN' }),
      }),
    ]);
  });
});

describe('search engines and the product pages (ADR 0041)', () => {
  it('describes an item with its short text, else the start of the long one', () => {
    expect(itemDescription(item)).toBe('Praktyczny kurs.');
    expect(itemDescription({ description: ' Krótko ', longDescription: '<p>x</p>' })).toBe(
      'Krótko',
    );
    expect(itemDescription({ description: null, longDescription: null })).toBeNull();
    const long = itemDescription({ description: 'słowo '.repeat(60), longDescription: null }) ?? '';
    expect(long.length).toBeLessThanOrEqual(161);
    expect(long).toMatch(/słowo…$/);
  });

  it('gives the canonical address and the sharing card; a hidden course is noindex', () => {
    expect(itemMetadata(site, item)).toMatchObject({
      title: 'Nawyki',
      description: 'Praktyczny kurs.',
      alternates: { canonical: 'https://anna.example.com/courses/nawyki' },
      openGraph: { images: [{ url: 'https://anna.example.com/media/t1/f1' }] },
    });
    expect(itemMetadata(site, item).robots).toBeUndefined();
    expect(itemMetadata(site, { ...item, hidden: true }).robots).toEqual({
      index: false,
      follow: true,
    });
  });

  it('gives a course or a product with its offer, and the catalogue as a list', () => {
    expect(itemStructuredData(site, item)).toMatchObject({
      '@type': 'Course',
      provider: { name: 'Akademia Anny' },
      offers: { price: '497.00', priceCurrency: 'PLN', category: 'Paid' },
    });
    const free = { ...item, kind: 'file' as const, price: { ...item.price, amount: 0 } };
    expect(itemStructuredData(site, free)).toMatchObject({
      '@type': 'Product',
      offers: { price: '0.00', category: 'Free' },
    });
    expect(storeStructuredData(site, [{ ...item, lessonCount: 1 }])).toMatchObject({
      itemListElement: [{ position: 1, url: 'https://anna.example.com/courses/nawyki' }],
    });
  });
});
