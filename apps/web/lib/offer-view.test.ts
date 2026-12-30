import type { PageOffer } from '@openeduro/app';
import { describe, expect, it } from 'vitest';
import { offerView } from './offer-view';

// ADR 0043: what the blocks of a sales page say about its course or product, in the page's language.

const price = {
  amount: 49_700,
  currency: 'PLN' as const,
  compareAt: null,
  installments: null,
  until: null,
};
const offer: PageOffer = {
  kind: 'course',
  id: 'c1',
  title: 'Nawyki',
  slug: 'nawyki',
  path: '/courses/nawyki',
  coverFileId: null,
  price,
  open: true,
  description: null,
  longDescription: null,
  language: 'pl',
  hidden: false,
  accessDays: null,
  modules: [
    {
      title: 'Start',
      description: null,
      lessons: [
        { title: 'Witaj', kind: 'video', freePreview: true },
        { title: 'Dalej', kind: 'text', freePreview: false },
      ],
    },
  ],
  contents: [],
};
const pl = { language: 'pl', timeZone: 'Europe/Warsaw', preview: false } as const;
const plain = (text: string | null | undefined) => text?.replace(/\s/g, ' ');

describe('offerView', () => {
  it('writes the price, the way into the cart and the program', () => {
    const view = offerView(offer, pl);
    expect(plain(view.price)).toBe('497,00 zł');
    expect(view.before).toBeNull();
    expect(view.action).toEqual({ label: 'Kup', href: '/checkout?add=course:nawyki' });
    expect(view.closed).toBeNull();
    expect(view.notes).toEqual(['Dostęp bez limitu czasu.']);
    expect(view.program).toEqual([
      {
        title: 'Moduł 1 · Start',
        description: null,
        lessons: [
          { title: 'Witaj', notes: ['Wideo', 'Darmowy podgląd'] },
          { title: 'Dalej', notes: ['Tekst'] },
        ],
      },
    ]);
  });

  it('writes a promo with its end, the price before it, and installments', () => {
    const view = offerView(
      {
        ...offer,
        kind: 'file',
        price: {
          amount: 30_000,
          currency: 'PLN',
          compareAt: 40_000,
          installments: 3,
          until: new Date('2027-01-02T17:30:00Z'),
        },
      },
      pl,
    );
    expect(plain(view.before?.price)).toBe('400,00 zł');
    expect(plain(view.notes[0])).toBe('Promocja do 2 stycznia 18:30');
    expect(plain(view.notes[1])).toContain('Albo 3 raty kartą: 100,00 zł teraz');
    expect(view.action?.href).toBe('/checkout?add=product:nawyki');
  });

  it('writes a free item in English', () => {
    const free = { ...offer, accessDays: 30, price: { ...price, amount: 0 } };
    const view = offerView(free, { ...pl, language: 'en' });
    expect(view).toMatchObject({
      price: 'Free',
      action: { label: 'Get it free' },
      notes: ['Access for 30 days after purchase.'],
    });
  });

  it('says the sale is closed, without a price or a button', () => {
    expect(offerView({ ...offer, price: null }, pl)).toMatchObject({
      price: null,
      action: null,
      closed: 'Sprzedaż zamknięta',
      notes: [],
      program: [{ title: 'Moduł 1 · Start' }],
    });
  });

  it('keeps the program of a draft or private item for the creator’s preview', () => {
    const draft = { ...offer, price: null, open: false };
    expect(offerView(draft, pl).program).toEqual([]);
    expect(offerView(draft, { ...pl, preview: true }).program).toHaveLength(1);
  });

  it('lists what a bundle holds', () => {
    const view = offerView(
      { ...offer, kind: 'bundle', modules: [], contents: [{ kind: 'course', title: 'Sen' }] },
      pl,
    );
    expect(view.program).toEqual([{ title: 'Sen', description: 'Kurs online', lessons: [] }]);
  });
});
