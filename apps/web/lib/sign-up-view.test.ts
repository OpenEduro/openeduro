import type { PageOffer } from '@openeduro/app';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { signUpView } from './sign-up-view';

// ADR 0044: the form of a free product on a built page.

const offer: PageOffer = {
  kind: 'file',
  id: 'p1',
  title: 'Checklista',
  slug: 'checklista',
  path: '/products/checklista',
  coverFileId: null,
  price: { amount: 0, currency: 'PLN', compareAt: null, installments: null, until: null },
  open: true,
  description: null,
  longDescription: null,
  language: null,
  hidden: false,
  accessDays: null,
  modules: [],
  contents: [],
};
const options = { language: 'pl', platform: 'Akademia Anny', links: [] } as const;

describe('signUpView', () => {
  it('opens for a free product only, never for a course', () => {
    expect(signUpView(offer, options).closed).toBeNull();
    expect(signUpView({ ...offer, kind: 'bundle' }, options).closed).toBeNull();
    const paid = { amount: 100, currency: 'PLN' as const, compareAt: null, installments: null };
    for (const closed of [
      { ...offer, kind: 'course' as const },
      { ...offer, price: null },
      { ...offer, price: { ...paid, until: null } },
    ]) {
      expect(signUpView(closed, options).closed).toBe('Zapisy zamknięte');
    }
  });

  it('asks to accept only the documents the creator set, linked in a new tab', () => {
    expect(signUpView(offer, options).agreement).toBeNull();
    const url = 'https://anna.example.com/polityka';
    const view = signUpView(offer, { ...options, links: [{ document: 'privacy', url }] });
    const html = renderToStaticMarkup(createElement('p', null, view.agreement));
    expect(html).toContain('Akceptuję <a href="https://anna.example.com/polityka"');
    expect(html).toContain('(otwiera się w nowej karcie)');
    expect(view.legalKey).toBe(`privacy ${url}`);
  });

  it('writes its texts in the page’s language, leaving a place for the address', () => {
    const { marketing, texts } = signUpView(offer, { ...options, language: 'en' });
    expect(marketing).toContain('Akademia Anny');
    expect(texts.submit).toBe('Get it');
    expect(texts.done.confirm.text).toContain('{email}');
    expect(texts.errors.maxLength).toContain('120');
  });
});
