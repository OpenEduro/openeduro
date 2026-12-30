import type { DocumentBlock, PageDocument } from '@openeduro/page-document/document';
import type { PageLanguage, PageTemplate } from './rules';

/**
 * The starting points of a new page (mockup PagesList's empty state, ADR 0027), in the platform's language. Plain
 * documents of the builder's blocks: the creator changes everything. Buttons start without an address, so a page
 * published as it is shows no dead link (ADR 0019).
 */

const px = (value: number) => ({ value, unit: 'px' });
const sides = (value: number) => ({
  top: px(value),
  right: px(value),
  bottom: px(value),
  left: px(value),
});

/** A section with room around it, less on a phone. */
const section = (
  id: string,
  tag: string,
  label: string,
  items: DocumentBlock[],
): DocumentBlock => ({
  type: 'Container',
  props: {
    id,
    tag,
    label,
    styles: {
      desktop: { normal: { padding: sides(40) } },
      mobile: { normal: { padding: sides(24) } },
    },
    items,
  },
});

const heading = (id: string, text: string, level: 'h1' | 'h2'): DocumentBlock => ({
  type: 'Heading',
  props: { id, text, level, styles: {} },
});

const paragraphs = (id: string, texts: string[]): DocumentBlock => ({
  type: 'Text',
  props: { id, text: texts.map((text) => `<p>${text}</p>`).join(''), styles: {} },
});

const button = (id: string, label: string, href = ''): DocumentBlock => ({
  type: 'Button',
  props: { id, label, href, newTab: false, rel: [], styles: {} },
});

const question = (id: string, summary: string, answer: string): DocumentBlock => ({
  type: 'Details',
  props: {
    id,
    summary,
    open: false,
    styles: {},
    items: [paragraphs(`${id}-answer`, [answer])],
  },
});

interface SalesText {
  title: string;
  lead: string;
  cta: string;
  programLabel: string;
  program: string;
  offerLabel: string;
  offer: string;
  benefitsLabel: string;
  benefits: string;
  items: { term: string; description: string }[];
  faqLabel: string;
  faq: string;
  questions: [string, string][];
}

const SALES: Record<PageLanguage, SalesText> = {
  pl: {
    title: 'Tytuł Twojego kursu',
    lead: 'Jedno zdanie o tym, co kursant osiągnie dzięki kursowi.',
    cta: 'Dołącz teraz',
    programLabel: 'Program',
    program: 'Program',
    offerLabel: 'Zakup',
    offer: 'Dołącz do kursu',
    benefitsLabel: 'Korzyści',
    benefits: 'Co dostajesz',
    items: [
      { term: 'Lekcje wideo', description: 'Krótkie lekcje, które obejrzysz w dowolnym momencie.' },
      { term: 'Ćwiczenia', description: 'Zadania, które od razu wykorzystasz w praktyce.' },
      { term: 'Wsparcie', description: 'Odpowiedzi na pytania przez cały czas trwania kursu.' },
    ],
    faqLabel: 'Pytania',
    faq: 'Najczęstsze pytania',
    questions: [
      ['Jak długo mam dostęp do kursu?', 'Napisz tutaj, na jak długo kursant dostaje dostęp.'],
      ['Czy dostanę fakturę?', 'Napisz tutaj, jakie dokumenty sprzedaży wystawiasz.'],
    ],
  },
  en: {
    title: 'Your course title',
    lead: 'One sentence about what students achieve with your course.',
    cta: 'Join now',
    programLabel: 'Program',
    program: 'Program',
    offerLabel: 'Purchase',
    offer: 'Join the course',
    benefitsLabel: 'Benefits',
    benefits: 'What you get',
    items: [
      { term: 'Video lessons', description: 'Short lessons to watch whenever it suits you.' },
      { term: 'Exercises', description: 'Tasks you can put into practice right away.' },
      { term: 'Support', description: 'Answers to your questions for the whole course.' },
    ],
    faqLabel: 'Questions',
    faq: 'Frequently asked questions',
    questions: [
      ['How long do I have access?', 'Say here how long students get access for.'],
      ['Will I get an invoice?', 'Say here which sales documents you issue.'],
    ],
  },
};

interface AboutText {
  title: string;
  intro: string[];
  workLabel: string;
  work: string;
  workText: string[];
  cta: string;
}

const ABOUT: Record<PageLanguage, AboutText> = {
  pl: {
    title: 'O mnie',
    intro: [
      'Napisz, kim jesteś i czym się zajmujesz.',
      'Dodaj, skąd wiesz to, czego uczysz, i co Cię wyróżnia.',
    ],
    workLabel: 'Współpraca',
    work: 'Z kim pracuję',
    workText: ['Opisz osoby, którym pomagasz, i problemy, które razem rozwiązujecie.'],
    cta: 'Napisz do mnie',
  },
  en: {
    title: 'About me',
    intro: [
      'Say who you are and what you do.',
      'Add how you know what you teach, and what sets you apart.',
    ],
    workLabel: 'Working together',
    work: 'Who I work with',
    workText: ['Describe the people you help and the problems you solve together.'],
    cta: 'Get in touch',
  },
};

/** The purchase of the page's item: the header's button leads to it. */
const OFFER_ID = 'Offer-main';

/** `itemTitle` is the course or product the page sells (ADR 0043): only then it shows a program and a purchase. */
function salesPage(language: PageLanguage, itemTitle?: string): DocumentBlock[] {
  const text = SALES[language];
  return [
    section('Container-hero', 'header', '', [
      heading('Heading-hero', itemTitle || text.title, 'h1'),
      paragraphs('Text-hero', [text.lead]),
      button('Button-hero', text.cta, itemTitle ? `#${OFFER_ID}` : ''),
    ]),
    section('Container-benefits', 'section', text.benefitsLabel, [
      heading('Heading-benefits', text.benefits, 'h2'),
      {
        type: 'DefinitionList',
        props: { id: 'DefinitionList-benefits', items: text.items, styles: {} },
      },
    ]),
    ...(itemTitle
      ? [
          section('Container-program', 'section', text.programLabel, [
            heading('Heading-program', text.program, 'h2'),
            { type: 'Program' as const, props: { id: 'Program-main', styles: {} } },
          ]),
          section('Container-offer', 'section', text.offerLabel, [
            heading('Heading-offer', text.offer, 'h2'),
            {
              type: 'Offer' as const,
              props: {
                id: OFFER_ID,
                item: '',
                label: '',
                styles: { desktop: { normal: { maxWidth: px(480) } } },
              },
            },
          ]),
        ]
      : []),
    section('Container-faq', 'section', text.faqLabel, [
      heading('Heading-faq', text.faq, 'h2'),
      ...text.questions.map(([summary, answer], index) =>
        question(`Details-faq-${index + 1}`, summary, answer),
      ),
    ]),
  ];
}

function aboutPage(language: PageLanguage): DocumentBlock[] {
  const text = ABOUT[language];
  return [
    section('Container-about', 'header', '', [
      heading('Heading-about', text.title, 'h1'),
      paragraphs('Text-about', text.intro),
    ]),
    section('Container-work', 'section', text.workLabel, [
      heading('Heading-work', text.work, 'h2'),
      paragraphs('Text-work', text.workText),
      button('Button-contact', text.cta),
    ]),
  ];
}

interface SignUpText {
  title: string;
  lead: string;
  form: string;
}

const SIGN_UP: Record<PageLanguage, SignUpText> = {
  pl: {
    title: 'Tytuł darmowego materiału',
    lead: 'Jedno zdanie o tym, co odbiorca zyska dzięki materiałowi.',
    form: 'Odbierz za darmo',
  },
  en: {
    title: 'Your free material’s title',
    lead: 'One sentence about what people get from it.',
    form: 'Get it for free',
  },
};

/** The page of a free product (ADR 0044): what it is and the form that gives it. */
function signUpPage(language: PageLanguage, itemTitle?: string): DocumentBlock[] {
  const text = SIGN_UP[language];
  return [
    section('Container-hero', 'header', '', [
      heading('Heading-hero', itemTitle || text.title, 'h1'),
      paragraphs('Text-hero', [text.lead]),
    ]),
    section('Container-form', 'section', text.form, [
      heading('Heading-form', text.form, 'h2'),
      {
        type: 'SignUp',
        props: {
          id: 'SignUp-main',
          label: '',
          styles: { desktop: { normal: { maxWidth: px(480) } } },
        },
      },
    ]),
  ];
}

/** A new page's document: the template's blocks, titled with the page's name. */
export function templateDocument(
  template: PageTemplate,
  language: PageLanguage,
  name: string,
  itemTitle?: string,
): PageDocument {
  const content =
    template === 'sales'
      ? salesPage(language, itemTitle)
      : template === 'signup'
        ? signUpPage(language, itemTitle)
        : template === 'about'
          ? aboutPage(language)
          : [];
  return { root: { props: { title: name, description: '' } }, content };
}
