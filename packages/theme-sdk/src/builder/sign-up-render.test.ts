import { Render } from '@puckeditor/core/rsc';
import { createElement } from 'react';
import { prerender } from 'react-dom/static';
import { describe, expect, it } from 'vitest';
import { renderConfig, type BuilderData, type BuilderVariant } from './blocks';
import type { SignUpView } from './sign-up';

// ADR 0044: the sign-up form's texts and state come with the render, never from the stored page.

const view = (over: Partial<SignUpView> = {}): SignUpView => ({
  closed: null,
  agreement: 'Akceptuję politykę',
  marketing: 'Chcę nowości',
  legalKey: '',
  texts: {
    title: 'Zapis',
    name: 'Imię',
    email: 'E-mail',
    submit: 'Odbierz',
    errors: { required: 'Wymagane', email: 'Zły e-mail', maxLength: 'Za długie', terms: 'Zaznacz' },
    notices: {},
    unexpected: 'Błąd',
    done: { confirm: { title: 'A', text: 'B {email}' }, granted: { title: 'C', text: 'D' } },
  },
  ...over,
});
// Waits for the form, which is a file of its own.
const render = async (signUp?: SignUpView, label = '', variant: BuilderVariant = 'page') => {
  const { prelude } = await prerender(
    createElement(Render, {
      config: renderConfig(variant),
      data: {
        root: { props: {} },
        content: [{ type: 'SignUp', props: { id: 'SignUp-1', label, styles: {} } }],
      } as unknown as BuilderData,
      metadata: signUp ? { signUp } : {},
    }),
  );
  return new Response(prelude).text();
};

describe('the sign-up block', () => {
  it('shows labelled fields, unticked boxes and the usual button text', async () => {
    const html = await render(view());
    expect(html).toContain('data-oe-id="SignUp-1"');
    expect(html).toMatch(/type="email"[^>]*required/);
    expect(html).toContain('Akceptuję politykę');
    expect(html).toContain('Chcę nowości');
    expect(html).not.toContain('checked');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Odbierz</);
  });

  it('shows the creator’s button text, and no agreement without documents', async () => {
    const html = await render(view({ agreement: null }), 'Wyślij <mi>');
    expect(html).toContain('Wyślij &lt;mi&gt;');
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
  });

  it('says the sign-up is closed instead of the form', async () => {
    const html = await render(view({ closed: 'Zapisy zamknięte' }));
    expect(html).toContain('Zapisy zamknięte');
    expect(html).not.toContain('<form');
  });

  it('shows nothing without a product or in a lesson', async () => {
    expect(await render()).not.toContain('oe-sign-up');
    expect(await render(view(), '', 'lesson')).not.toContain('oe-sign-up');
  });
});
