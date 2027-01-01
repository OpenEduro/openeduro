import { describe, expect, it } from 'vitest';
import type { StudentBrand } from '../src/layout';
import en from '../src/messages/en.json' with { type: 'json' };
import pl from '../src/messages/pl.json' with { type: 'json' };
import {
  certificateEmail,
  certificateRevokedEmail,
  freeClaimEmail,
  noticeEmail,
  orderConfirmationEmail,
  installmentOverdueEmail,
  installmentsCanceledEmail,
  assignmentGradedEmail,
  quizGradedEmail,
  refundEmail,
  studentAccessEmail,
  deleteAccountEmail,
  emailChangeEmail,
  studentLinkEmail,
  type OrderConfirmationInput,
  type RefundEmailInput,
} from '../src/student-emails';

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
const pln = (minor: number, locale = 'pl-PL') =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'PLN' }).format(minor / 100);

describe('emails to students in the branded layout (ADR 0036)', () => {
  it('sends every email from the platform, as HTML and text, with the transactional line', () => {
    const email = studentLinkEmail('loginLink', {
      locale: 'pl',
      to: 'marta@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://anna.example.com/learn/magic?token=t',
    });
    expect(email).toMatchObject({ to: 'marta@example.com', fromName: 'Akademia Anny' });
    expect(email.html).toContain('<html lang="pl">');
    expect(email.text).toContain(
      'Wiadomość transakcyjna — dostajesz ją, bo masz konto na platformie Akademia Anny.',
    );
  });

  it('builds the login link as in the mockup EmailLoginLink', () => {
    const email = studentLinkEmail('loginLink', {
      locale: 'pl',
      to: 'marta@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://anna.example.com/learn/magic?token=t',
    });
    expect(email.subject).toBe('Twój link do logowania');
    expect(email.text).toContain('Link działa 15 minut i można go użyć tylko raz.');
    expect(email.text).toContain('Zaloguj się: https://anna.example.com/learn/magic?token=t');
  });

  it('builds the password reset and the address verification, each with its button', () => {
    const input = {
      locale: 'pl' as const,
      to: 'm@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://a.example.com/x',
    };
    const reset = studentLinkEmail('resetPassword', input);
    const verify = studentLinkEmail('verifyEmail', input);
    expect(reset.subject).toBe('Ustaw nowe hasło');
    expect(reset.text).toContain('Ustaw nowe hasło: https://a.example.com/x');
    expect(verify.subject).toBe('Potwierdź adres e-mail');
    expect(verify.text).toContain('Potwierdź adres: https://a.example.com/x');
    expect(studentLinkEmail('resetPassword', { ...input, locale: 'en' }).subject).toBe(
      'Set a new password',
    );
  });

  it('builds the access to a course as in the mockup EmailWelcome, with its title in bold', () => {
    const email = studentAccessEmail({
      locale: 'pl',
      to: 'm@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://a.example.com/learn/magic?token=t',
      title: 'Pewność siebie w pracy',
      item: 'course',
      accessUntil: null,
      timeZone: 'Europe/Warsaw',
      magicLink: true,
    });
    expect(email.subject).toBe('Masz dostęp: Pewność siebie w pracy');
    expect(email.html).toContain('<strong>Pewność siebie w pracy</strong>');
    expect(email.text).toContain('Cześć Marta,');
    expect(email.text).toContain('Dostęp jest bez limitu czasu.');
    expect(email.text).toContain('link działa 15 minut.');
    expect(email.text).toContain('Zacznij kurs: https://a.example.com/learn/magic?token=t');
  });

  it("gives a product its own button and an access end date in the platform's time zone", () => {
    const email = studentAccessEmail({
      locale: 'pl',
      to: 'm@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://a.example.com/learn/login',
      title: 'Ebook',
      item: 'product',
      accessUntil: new Date('2027-01-31T23:30:00Z'),
      timeZone: 'Europe/Warsaw',
      magicLink: false,
    });
    expect(email.text).toContain('Dostęp masz do 01.02.2027.');
    expect(email.text).toContain('Zaloguj się tym samym adresem e-mail co zwykle.');
    expect(email.text).toContain('Pobierz pliki: https://a.example.com/learn/login');
    // A product is not a course: nothing tells the buyer to start one.
    expect(email.text).not.toMatch(/kurs/i);
  });

  it("dates the access end in the student's language", () => {
    const email = studentAccessEmail({
      locale: 'en',
      to: 'm@example.com',
      brand: BRAND,
      name: 'Marta',
      url: 'https://a.example.com/learn/login',
      title: 'Ebook',
      item: 'product',
      accessUntil: new Date('2027-01-31T23:30:00Z'),
      timeZone: 'Europe/Warsaw',
      magicLink: false,
    });
    expect(email.text).toContain('Your access lasts until 01/02/2027.');
  });

  it('puts the bold title in each access sentence exactly once, in both languages', () => {
    for (const messages of [pl, en]) {
      for (const sentence of [messages.access.course, messages.access.product]) {
        expect(sentence.split('{title}')).toHaveLength(2);
      }
    }
  });

  it('builds the free-product confirmation with one button per item', () => {
    const email = freeClaimEmail({
      locale: 'pl',
      to: 'm@example.com',
      brand: BRAND,
      items: [
        { title: 'Checklista', url: 'https://a.example.com/checkout/confirm?token=1' },
        { title: 'Ebook', url: 'https://a.example.com/checkout/confirm?token=2' },
      ],
    });
    expect(email.subject).toBe('Potwierdź odbiór: Akademia Anny');
    expect(email.html.match(/>Potwierdź odbiór<\/a>/g)).toHaveLength(2);
    expect(email.text).toContain('Checklista');
    expect(email.text).toContain(
      'Potwierdź odbiór: https://a.example.com/checkout/confirm?token=2',
    );
    expect(email.text).toContain('Linki działają 24 godziny.');
    // Nobody proved the address yet, so no typed name goes to it (ADR 0048).
    expect(email.text).toContain('Cześć,\n');
  });
});

describe('the order confirmation (mockup EmailReceipt, ADR 0036)', () => {
  const ORDER: OrderConfirmationInput = {
    locale: 'pl',
    to: 'm@example.com',
    brand: BRAND,
    url: 'https://a.example.com/learn',
    number: 10482,
    currency: 'PLN',
    items: [
      { kind: 'course', title: 'Pewność siebie w pracy', amount: 49700 },
      { kind: 'file', title: '30 dni nawyków', amount: 2900 },
    ],
    total: 52600,
    coupon: null,
    vatIncluded: true,
    installments: null,
    seller: { name: 'Anna Kowalska', taxId: '5250000000' },
    invoice: null,
    waiver: null,
    legal: [],
  };

  it('repeats the waiver the buyer ticked and the documents they accepted (ADR 0042)', () => {
    const { text, html } = orderConfirmationEmail({
      ...ORDER,
      waiver: 'Chcę dostępu od razu <b>',
      legal: [{ document: 'terms', url: 'https://a.example.com/regulamin' }],
    });
    expect(text).toContain('Twoja zgoda przy zamówieniu: „Chcę dostępu od razu <b>”.');
    expect(text).toContain('Regulamin: https://a.example.com/regulamin');
    expect(text).not.toContain('Polityka prywatności');
    expect(html).not.toContain('od razu <b>');
  });

  it('lists each item with its kind and price and the total with VAT', () => {
    const email = orderConfirmationEmail(ORDER);
    expect(email.subject).toBe('Zamówienie #10482 — potwierdzenie');
    expect(email.text).toContain('Dziękujemy za zamówienie.');
    expect(email.text).toContain(`Kurs: Pewność siebie w pracy — ${pln(49700)}`);
    expect(email.text).toContain(`Produkt: 30 dni nawyków — ${pln(2900)}`);
    expect(email.text).toContain(`Razem (w tym VAT) — ${pln(52600)}`);
    expect(email.text).toContain('Sprzedawca: Anna Kowalska, NIP 5250000000.');
    expect(email.text).toContain('Przejdź do swoich kursów: https://a.example.com/learn');
    expect(email.text).not.toMatch(/Faktura|Rachunek|Kod|Rata/);
  });

  it('names a bundle, the coupon with what it took off, and a seller that is not a VAT payer', () => {
    const email = orderConfirmationEmail({
      ...ORDER,
      items: [{ kind: 'bundle', title: 'Wszystko', amount: 8000 }],
      total: 8000,
      coupon: { code: 'JESIEN20', discount: 2000 },
      vatIncluded: false,
      seller: { name: 'Anna Kowalska', taxId: null },
    });
    expect(email.text).toContain(`Pakiet: Wszystko — ${pln(8000)}`);
    expect(email.text).toContain(`Razem — ${pln(8000)}`);
    expect(email.text).toContain(`Kod JESIEN20 obniżył cenę o ${pln(2000)}.`);
    expect(email.text).toContain('Sprzedawca: Anna Kowalska.');
  });

  it('shows the first of the installments, and says that the invoice comes from the invoicing service', () => {
    const email = orderConfirmationEmail({
      ...ORDER,
      installments: { count: 3, first: 17534 },
      invoice: { document: 'invoice', service: 'Fakturownia' },
    });
    expect(email.text).toContain(
      `Rata 1 z 3: ${pln(17534)}. Kolejne raty pobierzemy co miesiąc z tej samej karty.`,
    );
    expect(email.text).toContain('Faktura przyjdzie osobnym e-mailem od Fakturownia.');
    expect(
      orderConfirmationEmail({ ...ORDER, invoice: { document: 'bill', service: 'wFirma' } }).text,
    ).toContain('Rachunek przyjdzie osobnym e-mailem od wFirma.');
  });

  it('confirms an order discounted to 0, and leaves out the seller line without seller data', () => {
    const email = orderConfirmationEmail({
      ...ORDER,
      total: 0,
      seller: null,
      brand: { ...BRAND, seller: null },
    });
    expect(email.text).toContain(`Razem (w tym VAT) — ${pln(0)}`);
    expect(email.text).not.toContain('Sprzedawca');
  });

  it('is written in English for an English-speaking student', () => {
    const email = orderConfirmationEmail({
      ...ORDER,
      locale: 'en',
      invoice: { document: 'invoice', service: 'inFakt' },
    });
    expect(email.subject).toBe('Order #10482 — confirmation');
    expect(email.html).toContain('<html lang="en">');
    expect(email.text).toContain(`Course: Pewność siebie w pracy — ${pln(49700, 'en-GB')}`);
    expect(email.text).toContain('The invoice will come in a separate email from inFakt.');
    expect(email.text).toContain(
      'This is a transactional message: you get it because you have an account on Akademia Anny.',
    );
  });
});

describe('the refund email (ADR 0037)', () => {
  const REFUND: RefundEmailInput = {
    locale: 'pl',
    to: 'm@example.com',
    brand: BRAND,
    name: 'Marta',
    number: 10482,
    currency: 'PLN',
    amount: 10000,
    accessClosed: false,
    invoice: null,
  };

  it('says what was refunded for which order, and when the money comes back', () => {
    const email = refundEmail(REFUND);
    expect(email).toMatchObject({ to: 'm@example.com', fromName: 'Akademia Anny' });
    expect(email.subject).toBe('Zwrot do zamówienia #10482');
    expect(email.text).toContain('Cześć Marta,');
    expect(email.text).toContain(`zleciliśmy zwrot ${pln(10000)} za zamówienie #10482.`);
    expect(email.html).toContain(`<strong>${pln(10000)}</strong>`);
    expect(email.text).toContain('zwykle w ciągu kilku dni roboczych');
    expect(email.text).toContain('Dostęp do materiałów z zamówienia zostaje bez zmian.');
    expect(email.text).not.toContain('Korekt');
  });

  it('says that access closed, and that the correction comes from the invoicing service', () => {
    const email = refundEmail({
      ...REFUND,
      accessClosed: true,
      invoice: { document: 'invoice', service: 'Fakturownia' },
    });
    expect(email.text).toContain('Dostęp do materiałów z zamówienia został zamknięty.');
    expect(email.text).toContain('Korektę faktury wyśle Fakturownia osobnym e-mailem.');
    expect(
      refundEmail({ ...REFUND, invoice: { document: 'bill', service: 'wFirma' } }).text,
    ).toContain('Korektę rachunku wyśle wFirma osobnym e-mailem.');
  });

  it('is written in English for an English-speaking student', () => {
    const email = refundEmail({
      ...REFUND,
      locale: 'en',
      currency: 'EUR',
      accessClosed: true,
      invoice: { document: 'invoice', service: 'inFakt' },
    });
    const eur = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' }).format(100);
    expect(email.subject).toBe('Refund for order #10482');
    expect(email.text).toContain(`we have refunded ${eur} for order #10482.`);
    expect(email.text).toContain('Your access to the items of this order has ended.');
    expect(email.text).toContain('inFakt will send the corrected invoice in a separate email.');
  });
});

describe('the email about a graded quiz (ADR 0055, mockup EmailGraded)', () => {
  const GRADED = {
    locale: 'pl' as const,
    to: 'm@example.com',
    brand: BRAND,
    name: 'Marta',
    quiz: 'Sprawdź się',
    passed: true,
    percent: 83,
    pass: 80,
    again: false,
    comments: [{ question: 'Opisz plan.', comment: 'Dobry początek!' }],
    url: 'https://anna.example.com/learn/courses/kurs/lessons/1',
  };

  it('says the result with the comments, and leads to the quiz', () => {
    const email = quizGradedEmail(GRADED);
    expect(email.subject).toBe('Quiz „Sprawdź się”: zaliczony');
    expect(email.html).toContain('<strong>zaliczony (83%)</strong>');
    expect(email.text).toContain('Opisz plan. Dobry początek!');
    expect(email.text).toContain(GRADED.url);
    expect(email.text).toContain('Zobacz wynik');
    expect(email.text).not.toContain('jeszcze raz');
  });

  it('offers another try when there is one, and shortens a long comment', () => {
    const email = quizGradedEmail({
      ...GRADED,
      locale: 'en',
      passed: false,
      percent: 40,
      again: true,
      comments: [{ question: 'Your plan.', comment: 'x'.repeat(2000) }],
    });
    expect(email.subject).toBe('Quiz “Sprawdź się”: not passed');
    expect(email.text).toContain('You can try again.');
    expect(email.text).toContain(`${'x'.repeat(499)}…`);
    expect(email.text).not.toContain('x'.repeat(500));
  });
});

describe('the email about a graded assignment (ADR 0056, mockup EmailGraded)', () => {
  const GRADED = {
    locale: 'pl' as const,
    to: 'm@example.com',
    brand: BRAND,
    name: 'Marta',
    assignment: 'Plan tygodnia',
    passed: false,
    score: 4,
    points: 10,
    pass: 6,
    comment: 'Dodaj liczby do planu.',
    attemptsLeft: 1,
    dueOn: '2027-01-15',
    url: 'https://anna.example.com/learn/courses/kurs/lessons/1',
  };

  it('returns work for changes with the comment, what is left and until when', () => {
    const email = assignmentGradedEmail(GRADED);
    expect(email.subject).toBe('Zadanie „Plan tygodnia”: do poprawy');
    expect(email.html).toContain('<strong>do poprawy (4/10 pkt)</strong>');
    expect(email.text).toContain('Próg zaliczenia: 6 pkt.');
    expect(email.text).toContain('Dodaj liczby do planu.');
    expect(email.text).toContain('Masz jeszcze 1 podejście. Termin: 15 stycznia 2027.');
    expect(email.text).toContain('Popraw zadanie');
    expect(email.text).toContain(GRADED.url);
  });

  it('says that the work passed, or that no attempt is left', () => {
    const passed = assignmentGradedEmail({ ...GRADED, passed: true, score: 9, comment: '' });
    expect(passed.subject).toBe('Zadanie „Plan tygodnia”: zaliczone');
    expect(passed.text).not.toContain('Masz jeszcze');
    expect(passed.text).toContain('Zobacz ocenę');
    const failed = assignmentGradedEmail({ ...GRADED, locale: 'en', attemptsLeft: 0 });
    expect(failed.subject).toBe('Assignment “Plan tygodnia”: not passed');
    expect(failed.text).not.toContain('left');
  });
});

describe('the emails about installments (ADR 0039)', () => {
  const PLAN = {
    locale: 'pl' as const,
    to: 'm@example.com',
    brand: BRAND,
    name: 'Marta',
    number: 10482,
    items: ['Pewność siebie', 'Nawyki'],
  };
  const OVERDUE = {
    ...PLAN,
    kind: 'overdue' as const,
    currency: 'PLN',
    amount: 16_566,
    // Already the next day in Warsaw.
    suspendedAt: new Date('2027-01-13T23:30:00Z'),
    suspended: false,
    timeZone: 'Europe/Warsaw',
    url: 'https://invoice.stripe.com/i/1',
  };

  it('says what is unpaid, until when access lasts and where to pay', () => {
    const email = installmentOverdueEmail(OVERDUE);
    expect(email.subject).toBe('Nie udało się pobrać raty — zamówienie #10482');
    expect(email.text).toContain(
      `nie udało się pobrać raty ${pln(16_566)} za zamówienie #10482: Pewność siebie, Nawyki.`,
    );
    expect(email.text).toContain('Masz dostęp do 14 stycznia 2027.');
    expect(email.text).toContain(OVERDUE.url);
    expect(email.html).toContain(`href="${OVERDUE.url}"`);
  });

  it('names no past day once access is suspended', () => {
    const email = installmentOverdueEmail({ ...OVERDUE, suspended: true });
    expect(email.text).toContain('Dostęp jest wstrzymany. Po wpłacie otworzy się ponownie');
    expect(email.text).not.toContain('Masz dostęp do');
  });

  it('reminds in the student’s language', () => {
    const email = installmentOverdueEmail({ ...OVERDUE, kind: 'reminder', locale: 'en' });
    expect(email.subject).toBe('The installment for order #10482 is still unpaid');
    expect(email.text).toContain('You have access until 14 January 2027.');
  });

  it('says that the installments were cancelled, and whether access stays', () => {
    const closed = installmentsCanceledEmail({ ...PLAN, accessClosed: true });
    expect(closed.subject).toBe('Raty za zamówienie #10482 anulowane');
    expect(closed.text).toContain('Kolejne raty nie będą pobierane.');
    expect(closed.text).toContain('został zamknięty');
    expect(installmentsCanceledEmail({ ...PLAN, accessClosed: false }).text).toContain(
      'zostaje bez zmian',
    );
  });
});

describe("the emails of the student's account (ADR 0041)", () => {
  it.each(['pl', 'en'] as const)(
    'names the platform, the new address and the link (%s)',
    (locale) => {
      const input = { locale, to: 'm@example.com', brand: BRAND, name: 'Marta' };
      const change = emailChangeEmail({ ...input, newEmail: 'nowa@example.com' });
      const remove = deleteAccountEmail({ ...input, url: 'https://a.example.com/x' });
      expect(change.html).toContain('<strong>nowa@example.com</strong>');
      expect(change.text).toContain('nowa@example.com');
      expect(remove.text).toContain('https://a.example.com/x');
      for (const email of [change, remove]) expect(email.text).toContain(BRAND.platform);
    },
  );
});

describe('a notice of the creator’s funnel (ADR 0054)', () => {
  const email = (over: object = {}) =>
    noticeEmail({
      locale: 'pl',
      to: 'ola@example.com',
      brand: BRAND,
      title: 'Wróć,\nOla',
      text: 'Czeka lekcja <b>3</b>.\n\nDo zobaczenia!',
      button: { label: 'Wracam', url: 'https://anna.example.com/learn' },
      unsubscribePage: 'https://anna.example.com/learn/unsubscribe?notice=1',
      unsubscribeUrl: 'https://anna.example.com/learn/api/unsubscribe?notice=1',
      ...over,
    });

  it('carries the creator’s words, escaped, and the way out in every version', () => {
    const { subject, html, text, unsubscribeUrl } = email();
    expect(subject).toBe('Wróć, Ola');
    expect(html).toContain('Czeka lekcja &lt;b&gt;3&lt;/b&gt;.');
    expect(html).toContain('href="https://anna.example.com/learn/unsubscribe?notice=1"');
    expect(text).toContain('Wracam: https://anna.example.com/learn');
    expect(text).toContain('Wypisz się: https://anna.example.com/learn/unsubscribe?notice=1');
    expect(text).not.toContain('transakcyjna');
    expect(unsubscribeUrl).toBe('https://anna.example.com/learn/api/unsubscribe?notice=1');
  });

  it('needs no button', () => {
    expect(email({ button: null }).text).not.toContain('Wracam');
  });
});

describe('certificates (ADR 0057, mockup EmailCertificate)', () => {
  const input = {
    locale: 'pl',
    to: 'ola@example.com',
    brand: BRAND,
    name: 'Ola Nowak',
    course: 'Mini-kurs <b>',
    number: 'MKN-2027-000412',
  } as const;

  it('tells the number, the last day and where anyone checks it', () => {
    const email = certificateEmail({
      ...input,
      title: 'Mini-kurs',
      expiresOn: '2028-01-10',
      url: 'https://anna.example.com/learn/certificates/1',
      verifyUrl: 'https://anna.example.com/c/AB',
    });
    expect(email.subject).toBe('Gratulacje! Twój certyfikat: Mini-kurs');
    expect(email.html).toContain('<strong>MKN-2027-000412</strong>');
    expect(email.html).toContain('Mini-kurs &lt;b&gt;');
    expect(email.text).toContain('ważny do 10 stycznia 2028');
    expect(email.text).toContain('https://anna.example.com/c/AB');
    expect(email.text).toContain(
      'Zobacz certyfikat: https://anna.example.com/learn/certificates/1',
    );
  });

  it("gives the reason of a revoked one, the creator's own when they wrote it", () => {
    const email = (reason: 'refund' | 'other', note: string) =>
      certificateRevokedEmail({ ...input, reason, note });
    expect(email('refund', '').subject).toBe('Certyfikat MKN-2027-000412 został odwołany');
    expect(email('refund', '').text).toContain('Powód: zwrot płatności za kurs.');
    expect(email('other', 'zła data').text).toContain('Powód: zła data.');
  });
});
