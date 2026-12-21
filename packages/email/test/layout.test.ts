import { describe, expect, it } from 'vitest';
import { renderStudentEmail, type StudentBrand } from '../src/layout';

const BRAND: StudentBrand = {
  platform: 'Akademia Anny',
  color: '#C2410C',
  seller: {
    name: 'Anna Kowalska',
    street: 'ul. Przykładowa 1',
    postalCode: '00-001',
    city: 'Warszawa',
  },
};

const welcome = (brand: StudentBrand = BRAND) =>
  renderStudentEmail(brand, {
    locale: 'pl',
    subject: 'Masz dostęp: Pewność siebie w pracy',
    preheader: 'Zaloguj się jednym kliknięciem.',
    blocks: [
      { kind: 'paragraph', parts: ['Cześć Marta,'] },
      {
        kind: 'paragraph',
        parts: ['dziękuję za zakup kursu ', { strong: 'Pewność siebie w pracy' }, '.'],
      },
      { kind: 'button', label: 'Zacznij kurs', url: 'https://anna.example.com/learn?x=1&y=2' },
    ],
    transactional: 'Wiadomość transakcyjna — dostajesz ją, bo masz konto w Akademii Anny.',
  });

describe('the branded layout of emails to students (ADR 0036)', () => {
  it('sends the subject, an HTML version and a text version of the same content', () => {
    const email = welcome();
    expect(email.subject).toBe('Masz dostęp: Pewność siebie w pracy');
    expect(email.html).toMatch(/^<!doctype html>/i);
    expect(email.html).toContain('<html lang="pl">');
    expect(email.text).toContain('Cześć Marta,');
    expect(email.text).toContain('dziękuję za zakup kursu Pewność siebie w pracy.');
    expect(email.text).toContain('Zacznij kurs: https://anna.example.com/learn?x=1&y=2');
  });

  it("shows the platform's name in its brand colour and the button in the same colour with white text", () => {
    const { html } = welcome({ ...BRAND, color: '#0F766E' });
    expect(html).toContain('background:#0F766E;color:#FFFFFF');
    expect(html).toContain('>Akademia Anny</td>');
    expect(html).toMatch(
      /<a href="https:\/\/anna\.example\.com\/learn\?x=1&amp;y=2"[^>]*background:#0F766E;color:#FFFFFF[^>]*>Zacznij kurs<\/a>/,
    );
    expect(html).toContain('<strong>Pewność siebie w pracy</strong>');
  });

  it('hides the preheader from view and from screen readers', () => {
    expect(welcome().html).toMatch(
      /<div aria-hidden="true" style="display:none;[^"]*">Zaloguj się jednym kliknięciem\.<\/div>/,
    );
  });

  it("puts the seller's name, the platform and the address in the footer, then the transactional line", () => {
    const { html, text } = welcome();
    const footer = 'Anna Kowalska · Akademia Anny · ul. Przykładowa 1, 00-001 Warszawa';
    expect(html).toContain(`${footer}<br>Wiadomość transakcyjna`);
    expect(text).toMatch(new RegExp(`--\\n${footer}\\nWiadomość transakcyjna`));
  });

  it('shows only the platform in the footer without seller data, with no empty separators', () => {
    const { html, text } = welcome({ ...BRAND, seller: null });
    expect(html).toContain('>Akademia Anny<br>Wiadomość transakcyjna');
    expect(text).toContain('--\nAkademia Anny\nWiadomość transakcyjna');
    expect(html).not.toContain(' · ');
  });

  it('escapes every value, so a title or a name never becomes markup', () => {
    const { html, text } = renderStudentEmail(
      { ...BRAND, platform: 'A & B <Academy>' },
      {
        locale: 'pl',
        subject: '<b>Kurs</b>',
        preheader: '"quoted"',
        blocks: [
          { kind: 'paragraph', parts: [{ strong: '<b>Kurs & "test"</b>' }] },
          {
            kind: 'table',
            rows: [{ label: "<i>O'Reilly</i>", amount: '1,00 zł' }],
            total: { label: 'Razem', amount: '1,00 zł' },
          },
        ],
        transactional: 'x',
      },
    );
    expect(html).not.toMatch(/<b>|<i>|<Academy>/);
    expect(html).toContain('&lt;b&gt;Kurs &amp; &quot;test&quot;&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;O&#39;Reilly&lt;/i&gt;');
    expect(html).toContain('<title>&lt;b&gt;Kurs&lt;/b&gt;</title>');
    expect(text).toContain('<b>Kurs & "test"</b>');
  });

  it('renders an order table with its total, in both versions', () => {
    const { html, text } = renderStudentEmail(BRAND, {
      locale: 'pl',
      subject: 'Zamówienie #12',
      preheader: '526,00 zł',
      blocks: [
        {
          kind: 'table',
          rows: [
            { label: 'Kurs: Pewność siebie w pracy', amount: '497,00 zł' },
            { label: 'Ebook: 30 dni nawyków (oferta)', amount: '29,00 zł' },
          ],
          total: { label: 'Razem (w tym VAT)', amount: '526,00 zł' },
        },
      ],
      transactional: 'x',
    });
    expect(html).toContain('<table role="presentation"');
    expect(html).toMatch(/Ebook: 30 dni nawyków \(oferta\)<\/td><td[^>]*>29,00 zł<\/td>/);
    expect(html).toMatch(/Razem \(w tym VAT\)<\/td><td[^>]*>526,00 zł<\/td>/);
    expect(text).toContain('Kurs: Pewność siebie w pracy — 497,00 zł');
    expect(text).toContain('Razem (w tym VAT) — 526,00 zł');
  });

  it('refuses a button link that is not an absolute http(s) address, and a colour that is not #RRGGBB', () => {
    const render = (url: string, color = '#C2410C') =>
      renderStudentEmail(
        { ...BRAND, color },
        {
          locale: 'pl',
          subject: 's',
          preheader: 'p',
          blocks: [{ kind: 'button', label: 'Go', url }],
          transactional: 't',
        },
      );
    expect(() => render('javascript:alert(1)')).toThrow(/link/);
    expect(() => render('/learn')).toThrow(/link/);
    expect(() => render('https://a.example.com', 'red;background:url(x)')).toThrow(/colour/);
    expect(() => render('http://localhost:3000/learn')).not.toThrow();
  });
});
