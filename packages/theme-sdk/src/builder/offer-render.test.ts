import { Render } from '@puckeditor/core/rsc';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderConfig, type BuilderData, type BuilderVariant } from './blocks';
import type { OfferView } from './offer';

// ADR 0043: the price, the purchase and the program come with the render, never from the stored page.

const ITEM = 'product:0b0f8f0e-6f0a-4c39-9d3c-1c7d4e1f2a3b';
const view = (over: Partial<OfferView> = {}): OfferView => ({
  title: 'Kurs <Nawyki>',
  price: '497,00 zł',
  before: null,
  notes: ['Dostęp bez limitu czasu.'],
  action: { label: 'Kup', href: '/checkout?add=course:nawyki' },
  closed: null,
  program: [
    {
      title: 'Moduł 1 · Start',
      description: 'Pierwsze kroki',
      lessons: [{ title: 'Witaj', notes: ['Wideo', 'Darmowy podgląd'] }],
    },
  ],
  ...over,
});
const offer = (props: Record<string, unknown> = {}) => ({
  type: 'Offer',
  props: { id: 'Offer-1', item: '', label: '', styles: {}, ...props },
});
const program = { type: 'Program', props: { id: 'Program-1', styles: {} } };
const render = (
  content: unknown[],
  offers?: Record<string, OfferView>,
  variant: BuilderVariant = 'page',
) =>
  renderToStaticMarkup(
    createElement(Render, {
      config: renderConfig(variant),
      data: { root: { props: {} }, content } as unknown as BuilderData,
      metadata: { ...(offers ? { offers } : {}) },
    }),
  );

describe('the offer block', () => {
  it('shows the page’s item with its price now and the way into the cart', () => {
    const html = render([offer()], { '': view() });
    expect(html).toContain('id="Offer-1"');
    expect(html).toContain('Kurs &lt;Nawyki&gt;');
    expect(html).toContain('497,00 zł');
    expect(html).toContain('href="/checkout?add=course:nawyki"');
    expect(html).toContain('>Kup</a>');
    expect(html).toContain('Dostęp bez limitu czasu.');
  });

  it('shows the price before a reduction, and the creator’s own button text', () => {
    const html = render([offer({ label: 'Dołącz' })], {
      '': view({ before: { label: 'Cena przed obniżką:', price: '597,00 zł' } }),
    });
    expect(html).toContain('<s>597,00 zł</s>');
    expect(html).toContain('Cena przed obniżką:');
    expect(html).toContain('>Dołącz</a>');
  });

  it('shows another item when it names one', () => {
    const html = render([offer({ item: ITEM })], {
      '': view(),
      [ITEM]: view({ title: 'Pakiet' }),
    });
    expect(html).toContain('Pakiet');
    expect(html).not.toContain('Nawyki');
  });

  it('says the sale is closed instead of the button', () => {
    const html = render([offer({ label: 'Dołącz' })], {
      '': view({ price: null, action: null, closed: 'Sprzedaż zamknięta' }),
    });
    expect(html).toContain('Sprzedaż zamknięta');
    expect(html).not.toContain('<a');
  });

  it('shows nothing without an item, for a crafted name, or in a lesson', () => {
    expect(render([offer(), program])).not.toMatch(/oe-offer|oe-program/);
    expect(render([offer({ item: 'constructor' })], { '': view() })).not.toContain('oe-offer');
    expect(render([offer(), program], { '': view() }, 'lesson')).not.toMatch(/oe-offer|oe-program/);
  });
});

describe('the program block', () => {
  it('lists the modules with their lessons', () => {
    const html = render([program], { '': view() });
    expect(html).toContain('<h3 class="oe-program-title">Moduł 1 · Start</h3>');
    expect(html).toContain('Pierwsze kroki');
    expect(html).toContain('Witaj');
    expect(html).toContain('Darmowy podgląd');
  });

  it('is left out while there is nothing to list', () => {
    expect(render([program], { '': view({ program: [] }) })).not.toContain('oe-program');
  });
});
