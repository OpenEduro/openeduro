import { FileError } from '@openeduro/files';
import { UsageLimitReached } from '@openeduro/platform';
import {
  NEW_PRODUCT_SCHEMA,
  PRODUCT_FILE_NAME_MAX_LENGTH,
  PRODUCT_PRICE_MAX,
  PRODUCT_SCHEMA,
  ProductError,
} from '@openeduro/products';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  bundleItemsChanged,
  errorCountBySection,
  fileStep,
  firstSectionWithError,
  meetingsPayload,
  newProductErrors,
  newProductKind,
  newProductPayload,
  newProductTitle,
  productErrors,
  productFailure,
  productFileNameError,
  productFileNotice,
  productContent,
  productPayload,
  productValues,
  priceSummary,
  saleMoment,
  toggledItem,
  type ProductContent,
  type ProductValues,
} from './product-forms';

const ZONE = 'Europe/Warsaw';
const COURSE_ID = '7f1d6a52-4a3e-4f41-9d55-2b1c64a1e0b3';
const PRODUCT_ID = '0b9a7c8e-1f2d-4e3c-9a8b-7c6d5e4f3a2b';

const VALUES: ProductValues = {
  title: 'Ebook: 30 dni nawyków',
  slug: 'ebook-30-dni',
  description: '',
  price: '59',
  currency: 'PLN',
  compareAt: '',
  installments: '',
  leadMagnet: false,
  requireConfirmation: true,
  status: 'draft',
  saleFrom: '',
  saleTo: '',
  items: [],
  meetingType: '',
  meetingCount: '',
  longDescription: '',
  promoPrice: '',
  promoFrom: '',
  promoTo: '',
};
const FILE_DRAFT: ProductContent = { kind: 'file', files: 1, savedItems: 0, savedStatus: 'draft' };
const BUNDLE_DRAFT: ProductContent = {
  kind: 'bundle',
  files: 0,
  savedItems: 0,
  savedStatus: 'draft',
};
const TWO_ITEMS = [
  { kind: 'course', refId: COURSE_ID },
  { kind: 'product', refId: PRODUCT_ID },
] as const;

describe('newProductKind (?kind= of the new product link)', () => {
  it('takes a known kind and starts with a file otherwise', () => {
    expect(newProductKind('bundle')).toBe('bundle');
    expect(newProductKind('file')).toBe('file');
    expect(newProductKind(['bundle', 'file'])).toBe('bundle');
    expect(newProductKind('subscription')).toBe('file');
    expect(newProductKind(undefined)).toBe('file');
  });
});

describe('newProductErrors and newProductPayload', () => {
  const values = { kind: 'file', title: 'Ebook', slug: 'ebook' } as const;

  it('accepts a name and an address and builds what createProduct takes', () => {
    expect(newProductErrors(values)).toEqual({});
    const payload = newProductPayload({ ...values, title: '  Ebook ', slug: ' ebook ' });
    expect(payload).toEqual({ kind: 'file', title: 'Ebook', slug: 'ebook' });
    expect(NEW_PRODUCT_SCHEMA.safeParse(payload).success).toBe(true);
  });

  it('asks for a name of 3–120 characters and an address of the course format', () => {
    expect(newProductErrors({ ...values, title: ' ', slug: '' })).toEqual({
      title: { key: 'required' },
      slug: { key: 'required' },
    });
    expect(newProductErrors({ ...values, title: 'Eb', slug: 'Ebook 1' })).toEqual({
      title: { key: 'minLength', values: { min: 3 } },
      slug: { key: 'slugFormat' },
    });
    expect(newProductErrors({ ...values, title: 'x'.repeat(121) }).title).toEqual({
      key: 'maxLength',
      values: { max: 120, count: 121 },
    });
  });

  it('lets the address follow the name until the creator types another one', () => {
    const start = { kind: 'file', title: '', slug: '' } as const;
    const named = newProductTitle(start, 'Ebook: 30 dni nawyków');
    expect(named.slug).toBe('ebook-30-dni-nawykow');
    const typed = { ...named, slug: 'moj-ebook' };
    expect(newProductTitle(typed, 'Inny').slug).toBe('moj-ebook');
  });
});

describe('productValues (the editor from a saved product)', () => {
  it('shows the saved fields, the price as typed and the windows as dates and times of the platform', () => {
    expect(
      productValues(
        {
          title: 'Pakiet',
          slug: 'pakiet',
          description: null,
          status: 'active',
          price: { amount: 49_750, currency: 'EUR', compareAt: 69_700, installments: 3 },
          leadMagnet: false,
          requireConfirmation: false,
          // 1 March 00:00 and 31 March 23:59:59.999 in Warsaw.
          saleStartsAt: new Date('2027-02-28T23:00:00.000Z'),
          saleEndsAt: new Date('2027-03-31T21:59:59.999Z'),
          items: [...TWO_ITEMS],
          meetings: { typeId: COURSE_ID, count: 3 },
          longDescription: '<p>Długi <strong>opis</strong></p>',
          promo: {
            amount: 39_900,
            startsAt: new Date('2027-03-10T09:00:00.000Z'),
            endsAt: new Date('2027-03-12T21:00:00.000Z'),
          },
        },
        ZONE,
      ),
    ).toEqual({
      title: 'Pakiet',
      slug: 'pakiet',
      description: '',
      price: '497.50',
      currency: 'EUR',
      compareAt: '697',
      installments: '3',
      leadMagnet: false,
      requireConfirmation: false,
      status: 'active',
      saleFrom: '2027-03-01T00:00',
      saleTo: '2027-03-31T23:59',
      items: [...TWO_ITEMS],
      meetingType: COURSE_ID,
      meetingCount: '3',
      longDescription: '<p>Długi <strong>opis</strong></p>',
      promoPrice: '399',
      promoFrom: '2027-03-10T10:00',
      promoTo: '2027-03-12T22:00',
    });
  });

  it('shows a product without a price in the platform currency', () => {
    const values = productValues(
      {
        title: 'Ebook',
        slug: 'ebook',
        description: 'Opis',
        status: 'draft',
        price: null,
        leadMagnet: false,
        requireConfirmation: true,
        saleStartsAt: null,
        saleEndsAt: null,
        items: [],
        meetings: null,
        longDescription: null,
        promo: null,
      },
      ZONE,
      'EUR',
    );
    expect(values).toMatchObject({
      price: '',
      currency: 'EUR',
      saleFrom: '',
      saleTo: '',
      longDescription: '',
      promoPrice: '',
      promoFrom: '',
      promoTo: '',
    });
  });
});

describe('meetings of a product (ADR 0058)', () => {
  const draft: ProductContent = { ...FILE_DRAFT, kind: 'meetings', files: 0 };
  const values = { ...VALUES, meetingType: COURSE_ID, meetingCount: ' 3 ' };

  it('takes a type and 1 to 20 meetings, both or none until it is on sale', () => {
    expect(productErrors(values, draft)).toEqual({});
    expect(meetingsPayload(values)).toEqual({ typeId: COURSE_ID, count: 3 });
    expect(productErrors(VALUES, draft)).toEqual({});
    expect(meetingsPayload(VALUES)).toBeNull();
    expect(productErrors({ ...values, meetingType: '' }, draft)).toEqual({
      meetingType: { key: 'required' },
    });
    expect(productErrors({ ...values, meetingCount: '21' }, draft)).toEqual({
      meetingCount: { key: 'valueMax', values: { max: 20 } },
    });
    expect(productErrors({ ...VALUES, status: 'active' }, draft)).toMatchObject({
      meetingType: { key: 'required' },
      meetingCount: { key: 'required' },
    });
  });
  it('asks for both again once they were saved, even for a draft', () => {
    const missing = { meetingType: { key: 'required' }, meetingCount: { key: 'required' } };
    expect(productErrors(VALUES, { ...draft, savedItems: 1 })).toEqual(missing);
  });
});

describe('productContent (what the rules read of the saved product)', () => {
  it('counts its files and saved items and keeps its kind and status', () => {
    expect(
      productContent({
        kind: 'bundle',
        status: 'active',
        files: [],
        items: [...TWO_ITEMS],
      }),
    ).toEqual({ kind: 'bundle', files: 0, savedItems: 2, savedStatus: 'active' });
  });
});

describe('productErrors (mockup ProductEditor)', () => {
  it('accepts a valid draft, also without a price', () => {
    expect(productErrors(VALUES, FILE_DRAFT)).toEqual({});
    expect(productErrors({ ...VALUES, price: '' }, FILE_DRAFT)).toEqual({});
  });

  it('checks the name, the address and the short description', () => {
    expect(
      productErrors(
        { ...VALUES, title: 'Eb', slug: 'Zły adres', description: 'x'.repeat(501) },
        FILE_DRAFT,
      ),
    ).toEqual({
      title: { key: 'minLength', values: { min: 3 } },
      slug: { key: 'slugFormat' },
      description: { key: 'maxLength', values: { max: 500, count: 501 } },
    });
  });

  it('has no minimum or maximum price of its own, only what the column holds', () => {
    expect(productErrors({ ...VALUES, price: '0,01' }, FILE_DRAFT)).toEqual({});
    expect(productErrors({ ...VALUES, price: '21474836,47' }, FILE_DRAFT)).toEqual({});
    expect(productErrors({ ...VALUES, price: '21474836,48' }, FILE_DRAFT)).toEqual({
      price: { key: 'valueMax', values: { max: PRODUCT_PRICE_MAX / 100 } },
    });
    expect(productErrors({ ...VALUES, price: 'abc' }, FILE_DRAFT)).toEqual({
      price: { key: 'price' },
    });
  });

  it('wants a compare-at price above the price', () => {
    expect(productErrors({ ...VALUES, compareAt: '59' }, FILE_DRAFT)).toEqual({
      compareAt: { key: 'compareAtLow' },
    });
    expect(productErrors({ ...VALUES, compareAt: 'x' }, FILE_DRAFT)).toEqual({
      compareAt: { key: 'price' },
    });
    expect(productErrors({ ...VALUES, compareAt: '79' }, FILE_DRAFT)).toEqual({});
  });

  it('allows 2–12 installments of a paid product only', () => {
    expect(productErrors({ ...VALUES, installments: '1' }, FILE_DRAFT)).toEqual({
      installments: { key: 'valueMin', values: { min: 2 } },
    });
    expect(productErrors({ ...VALUES, installments: '13' }, FILE_DRAFT)).toEqual({
      installments: { key: 'valueMax', values: { max: 12 } },
    });
    expect(productErrors({ ...VALUES, installments: '2,5' }, FILE_DRAFT)).toEqual({
      installments: { key: 'integer' },
    });
    expect(productErrors({ ...VALUES, price: '0', installments: '3' }, FILE_DRAFT)).toEqual({
      installments: { key: 'installmentsFree' },
    });
    expect(productErrors({ ...VALUES, installments: '12' }, FILE_DRAFT)).toEqual({});
  });

  it('gives a lead magnet a price of 0 only', () => {
    expect(productErrors({ ...VALUES, leadMagnet: true }, FILE_DRAFT)).toEqual({
      price: { key: 'leadMagnetPrice' },
    });
    expect(productErrors({ ...VALUES, leadMagnet: true, price: '' }, FILE_DRAFT)).toEqual({
      price: { key: 'leadMagnetPrice' },
    });
    expect(productErrors({ ...VALUES, leadMagnet: true, price: '0' }, FILE_DRAFT)).toEqual({});
  });

  it('ends the sale window after its start, with real dates and times', () => {
    expect(
      productErrors(
        { ...VALUES, saleFrom: '2027-03-10T12:00', saleTo: '2027-03-10T11:59' },
        FILE_DRAFT,
      ),
    ).toEqual({ saleTo: { key: 'saleEndBeforeStart' } });
    expect(
      productErrors(
        { ...VALUES, saleFrom: '2027-03-10T12:00', saleTo: '2027-03-10T12:00' },
        FILE_DRAFT,
      ),
    ).toEqual({ saleTo: { key: 'saleEndBeforeStart' } });
    expect(
      productErrors(
        { ...VALUES, saleFrom: '2027-03-10T12:00', saleTo: '2027-03-10T12:01' },
        FILE_DRAFT,
      ),
    ).toEqual({});
    expect(productErrors({ ...VALUES, saleFrom: '2027-02-30T10:00' }, FILE_DRAFT)).toEqual({
      saleFrom: { key: 'date' },
    });
  });

  it('keeps the long description within its length', () => {
    expect(productErrors({ ...VALUES, longDescription: 'a'.repeat(20_001) }, FILE_DRAFT)).toEqual({
      longDescription: { key: 'maxLength', values: { max: 20_000, count: 20_001 } },
    });
  });

  it('puts a promo below a paid price, with its window inside the sale window', () => {
    const promo = { promoPrice: '39', promoFrom: '2027-03-10T10:00', promoTo: '2027-03-12T22:00' };
    expect(productErrors({ ...VALUES, ...promo }, FILE_DRAFT)).toEqual({});
    expect(productErrors({ ...VALUES, ...promo, promoPrice: '59' }, FILE_DRAFT)).toEqual({
      promoPrice: { key: 'promoHigh' },
    });
    expect(productErrors({ ...VALUES, ...promo, price: '' }, FILE_DRAFT)).toEqual({
      promoPrice: { key: 'promoNoPrice' },
    });
    expect(
      productErrors({ ...VALUES, ...promo, price: '0', leadMagnet: true }, FILE_DRAFT),
    ).toEqual({ promoPrice: { key: 'promoNoPrice' } });
    expect(productErrors({ ...VALUES, promoPrice: '39' }, FILE_DRAFT)).toEqual({
      promoFrom: { key: 'required' },
      promoTo: { key: 'required' },
    });
    expect(productErrors({ ...VALUES, ...promo, promoTo: '2027-03-10T10:00' }, FILE_DRAFT)).toEqual(
      { promoTo: { key: 'promoEndBeforeStart' } },
    );
    expect(
      productErrors(
        { ...VALUES, ...promo, saleFrom: '2027-03-11T00:00', saleTo: '2027-03-12T00:00' },
        FILE_DRAFT,
      ),
    ).toEqual({ promoFrom: { key: 'promoOutsideSale' }, promoTo: { key: 'promoOutsideSale' } });
    expect(productErrors({ ...VALUES, ...promo, promoPrice: 'abc' }, FILE_DRAFT)).toEqual({
      promoPrice: { key: 'price' },
    });
    // Dates without a promo price are not sent, so they are not checked.
    expect(productErrors({ ...VALUES, promoFrom: 'x' }, FILE_DRAFT)).toEqual({});
  });

  it('activates a product with a price and its content', () => {
    const activating = { ...VALUES, status: 'active' } as const;
    expect(productErrors(activating, FILE_DRAFT)).toEqual({});
    expect(productErrors({ ...activating, price: '' }, FILE_DRAFT)).toEqual({
      price: { key: 'priceRequired' },
    });
    expect(productErrors(activating, { ...FILE_DRAFT, files: 0 })).toEqual({
      status: { key: 'activateNoFile' },
    });
    // An active product keeps its price; its files are checked by the module when they change.
    const active = { ...FILE_DRAFT, files: 0, savedStatus: 'active' } as const;
    expect(productErrors({ ...activating, price: '' }, active)).toEqual({
      price: { key: 'priceRequired' },
    });
    expect(productErrors(activating, active)).toEqual({});
  });

  it('holds 2–20 courses and file products in a bundle once it has any', () => {
    expect(productErrors(VALUES, BUNDLE_DRAFT)).toEqual({});
    expect(productErrors({ ...VALUES, items: [TWO_ITEMS[0]] }, BUNDLE_DRAFT)).toEqual({
      items: { key: 'bundleMin', values: { min: 2 } },
    });
    expect(productErrors(VALUES, { ...BUNDLE_DRAFT, savedItems: 2 })).toEqual({
      items: { key: 'bundleMin', values: { min: 2 } },
    });
    expect(productErrors({ ...VALUES, status: 'active' }, BUNDLE_DRAFT)).toEqual({
      items: { key: 'bundleMin', values: { min: 2 } },
    });
    const many = Array.from({ length: 21 }, (_, index) => ({
      kind: 'course' as const,
      refId: `${index}`,
    }));
    expect(productErrors({ ...VALUES, items: many }, BUNDLE_DRAFT)).toEqual({
      items: { key: 'bundleMax', values: { max: 20 } },
    });
    expect(
      productErrors({ ...VALUES, status: 'active', items: [...TWO_ITEMS] }, BUNDLE_DRAFT),
    ).toEqual({});
  });
});

describe('productPayload (what updateProduct takes)', () => {
  it('sends the price in minor units and the windows as instants of the platform', () => {
    const payload = productPayload(
      {
        ...VALUES,
        title: ' Ebook ',
        description: '  Krótko. ',
        price: '497,50',
        currency: 'EUR',
        compareAt: '697',
        installments: ' 3 ',
        requireConfirmation: false,
        saleFrom: '2027-03-01T00:00',
        saleTo: '2027-03-31T23:59',
        longDescription: '<p>Długo.</p>',
        promoPrice: '399,99',
        promoFrom: '2027-03-10T10:00',
        promoTo: '2027-03-12T22:00',
      },
      ZONE,
    );
    expect(payload).toEqual({
      title: 'Ebook',
      slug: 'ebook-30-dni',
      description: 'Krótko.',
      price: { amount: 49_750, currency: 'EUR', compareAt: 69_700, installments: 3 },
      leadMagnet: false,
      requireConfirmation: false,
      saleStartsAt: new Date('2027-02-28T23:00:00.000Z'),
      saleEndsAt: new Date('2027-03-31T21:59:00.000Z'),
      longDescription: '<p>Długo.</p>',
      promo: {
        amount: 39_999,
        startsAt: new Date('2027-03-10T09:00:00.000Z'),
        endsAt: new Date('2027-03-12T21:00:00.000Z'),
      },
    });
    expect(PRODUCT_SCHEMA.safeParse(payload).success).toBe(true);
  });

  it('sends no price for an empty one and a free lead magnet without installments', () => {
    expect(productPayload({ ...VALUES, price: '', compareAt: '99' }, ZONE)).toMatchObject({
      price: null,
      description: null,
      saleStartsAt: null,
      saleEndsAt: null,
      longDescription: null,
      promo: null,
    });
    const free = productPayload({ ...VALUES, price: '0', leadMagnet: true }, ZONE);
    expect(free.price).toEqual({ amount: 0, currency: 'PLN', compareAt: null, installments: null });
    expect(PRODUCT_SCHEMA.safeParse(free).success).toBe(true);
  });
});

describe('bundle items', () => {
  it('adds a chosen item at the end and removes an unchosen one', () => {
    const one = toggledItem([], TWO_ITEMS[1], true);
    expect(one).toEqual([TWO_ITEMS[1]]);
    expect(toggledItem(one, TWO_ITEMS[0], true)).toEqual([TWO_ITEMS[1], TWO_ITEMS[0]]);
    expect(toggledItem(one, TWO_ITEMS[1], true)).toEqual(one);
    expect(toggledItem(one, { kind: 'product', refId: PRODUCT_ID }, false)).toEqual([]);
  });

  it('tells whether the items differ from the saved ones, order included', () => {
    expect(bundleItemsChanged([...TWO_ITEMS], [...TWO_ITEMS])).toBe(false);
    expect(bundleItemsChanged([...TWO_ITEMS].reverse(), [...TWO_ITEMS])).toBe(true);
    expect(bundleItemsChanged([TWO_ITEMS[0]], [...TWO_ITEMS])).toBe(true);
  });
});

describe('sections (ADR 0035: Podstawowe, Cena, Zawartość, Dostępność)', () => {
  it('finds the first section with an error and counts errors per section', () => {
    const errors = {
      saleTo: { key: 'saleEndBeforeStart' },
      compareAt: { key: 'compareAtLow' },
      price: { key: 'price' },
    } as const;
    expect(firstSectionWithError(errors)).toBe('price');
    expect(firstSectionWithError({ items: { key: 'bundleMin' } })).toBe('content');
    expect(firstSectionWithError({ longDescription: { key: 'maxLength' } })).toBe('basics');
    expect(firstSectionWithError({})).toBeNull();
    expect(errorCountBySection({ ...errors, promoTo: { key: 'promoEndBeforeStart' } })).toEqual({
      basics: 0,
      price: 3,
      content: 0,
      availability: 1,
    });
  });
});

describe('priceSummary (the editor shows what a buyer sees)', () => {
  const NOW = new Date('2027-03-11T12:00:00Z');

  it('shows the price, the discount from the compare-at price and the installment', () => {
    expect(
      priceSummary({ ...VALUES, price: '59', compareAt: '99', installments: '3' }, ZONE, NOW),
    ).toEqual({
      amount: 5900,
      compareAt: 9900,
      discountPercent: 40,
      installment: { count: 3, amount: 1967 },
      promo: false,
    });
    expect(priceSummary({ ...VALUES, price: '59' }, ZONE, NOW)).toEqual({
      amount: 5900,
      compareAt: null,
      discountPercent: null,
      installment: null,
      promo: false,
    });
  });

  it('shows the promo price while its window is on, the regular one struck through', () => {
    const promo = { promoPrice: '39', promoFrom: '2027-03-10T10:00', promoTo: '2027-03-12T22:00' };
    expect(priceSummary({ ...VALUES, ...promo }, ZONE, NOW)).toEqual({
      amount: 3900,
      compareAt: 5900,
      discountPercent: 34,
      installment: null,
      promo: true,
    });
    expect(
      priceSummary({ ...VALUES, ...promo }, ZONE, new Date('2027-03-13T00:00:00Z')),
    ).toMatchObject({
      amount: 5900,
      promo: false,
    });
  });

  it('has nothing to show without a valid price, and shows a free one', () => {
    expect(priceSummary({ ...VALUES, price: '' }, ZONE, NOW)).toBeNull();
    expect(priceSummary({ ...VALUES, price: 'abc' }, ZONE, NOW)).toBeNull();
    expect(priceSummary({ ...VALUES, price: '0', installments: '3' }, ZONE, NOW)).toMatchObject({
      amount: 0,
      installment: null,
    });
  });
});

describe('saleMoment (the countdown next to the status)', () => {
  const window = { saleFrom: '2027-03-10T10:00', saleTo: '2027-03-12T22:00' };

  it('says whether the sale starts later, runs until its end, has ended or is open', () => {
    expect(saleMoment(window, ZONE, new Date('2027-03-10T08:00:00Z'))).toEqual({
      kind: 'startsAt',
      at: new Date('2027-03-10T09:00:00Z'),
    });
    expect(saleMoment(window, ZONE, new Date('2027-03-11T08:00:00Z'))).toEqual({
      kind: 'endsAt',
      at: new Date('2027-03-12T21:00:00Z'),
    });
    expect(saleMoment(window, ZONE, new Date('2027-03-12T21:00:00Z'))).toEqual({
      kind: 'ended',
      at: new Date('2027-03-12T21:00:00Z'),
    });
    expect(saleMoment({ saleFrom: '', saleTo: '' }, ZONE, new Date())).toBeNull();
    expect(saleMoment({ saleFrom: 'x', saleTo: '' }, ZONE, new Date())).toBeNull();
  });
});

describe('files of a file product', () => {
  const files = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('moves a file one place up or down, never past the ends', () => {
    expect(fileStep(files, 'b', 'up')).toBe(0);
    expect(fileStep(files, 'b', 'down')).toBe(2);
    expect(fileStep(files, 'a', 'up')).toBeNull();
    expect(fileStep(files, 'c', 'down')).toBeNull();
    expect(fileStep(files, 'x', 'down')).toBeNull();
  });

  it('asks for a file name of at most the longest one shown', () => {
    expect(productFileNameError(' ')).toEqual({ key: 'required' });
    expect(productFileNameError('x'.repeat(PRODUCT_FILE_NAME_MAX_LENGTH + 1))).toEqual({
      key: 'maxLength',
      values: { max: PRODUCT_FILE_NAME_MAX_LENGTH, count: PRODUCT_FILE_NAME_MAX_LENGTH + 1 },
    });
    expect(productFileNameError('Rozdział 1.pdf')).toBeUndefined();
  });

  it('shows the refusals of the products and files modules', () => {
    expect(productFileNotice(new ProductError('too-many-files'))).toBe('tooManyFiles');
    expect(productFileNotice(new ProductError('not-ready'))).toBe('lastFile');
    expect(productFileNotice(new ProductError('invalid-file'))).toBe('invalidFile');
    expect(productFileNotice(new ProductError('not-found'))).toBe('notFound');
    expect(productFileNotice(new ProductError('wrong-kind'))).toBe('unexpected');
    expect(productFileNotice(new FileError('too-large'))).toBe('tooLarge');
    expect(productFileNotice(new Error('boom'))).toBe('unexpected');
  });
});

describe('productFailure (refusals of the products module)', () => {
  it('puts a taken address under the address', () => {
    expect(productFailure(new ProductError('slug-taken'))).toEqual({
      kind: 'fields',
      fields: { slug: { key: 'slugTaken' } },
    });
  });

  it('puts a product that cannot sell under its status, by kind', () => {
    expect(productFailure(new ProductError('not-ready'), 'file')).toEqual({
      kind: 'fields',
      fields: { status: { key: 'notReadyFile' } },
    });
    expect(productFailure(new ProductError('not-ready'), 'bundle')).toEqual({
      kind: 'fields',
      fields: { status: { key: 'notReadyBundle' } },
    });
  });

  it('puts an item that cannot be in the bundle under the items', () => {
    expect(productFailure(new ProductError('invalid-item'))).toEqual({
      kind: 'fields',
      fields: { items: { key: 'invalidItem' } },
    });
  });

  it('shows a hosted edition limit and notices above the form', () => {
    const limit = new UsageLimitReached({ kind: 'product', amount: 1 }, 10, 10);
    expect(productFailure(limit)).toEqual({ kind: 'limit', used: 10, limit: 10 });
    expect(productFailure(new ProductError('not-found'))).toEqual({
      kind: 'notice',
      notice: 'notFound',
    });
    expect(productFailure(new ProductError('wrong-kind'))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
    expect(productFailure(new Error('boom'))).toEqual({ kind: 'notice', notice: 'unexpected' });
  });

  it('puts a refused value under its field, the price parts under theirs', () => {
    const refused = (input: unknown) => {
      const result = PRODUCT_SCHEMA.safeParse(input);
      return result.success ? null : result.error;
    };
    const base = productPayload(VALUES, ZONE);
    expect(productFailure(refused({ ...base, title: '' }))).toEqual({
      kind: 'fields',
      fields: { title: { key: 'invalid' } },
    });
    expect(
      productFailure(refused({ ...base, price: { amount: 100, currency: 'PLN', compareAt: 50 } })),
    ).toEqual({ kind: 'fields', fields: { compareAt: { key: 'invalid' } } });
    expect(
      productFailure(
        refused({
          ...base,
          saleStartsAt: new Date('2027-03-02T00:00:00Z'),
          saleEndsAt: new Date('2027-03-01T00:00:00Z'),
        }),
      ),
    ).toEqual({ kind: 'fields', fields: { saleTo: { key: 'invalid' } } });
    expect(productFailure(new z.ZodError([]))).toEqual({
      kind: 'notice',
      notice: 'unexpected',
    });
  });
});
