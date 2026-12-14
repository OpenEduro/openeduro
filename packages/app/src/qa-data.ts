import { DEMO } from '@openeduro/auth';

// What `pnpm db:seed:qa` creates. docs/test-cases/regression.md lists the same data; change both together.

const DAY_MS = 24 * 60 * 60 * 1000;

export interface QaCourse {
  slug: string;
  title: string;
  status: 'draft' | 'published';
  visibility: 'public' | 'hidden' | 'private';
  price: {
    amount: number;
    currency: 'PLN' | 'EUR';
    compareAt?: number;
    installments?: number;
  } | null;
}

export interface QaProduct {
  slug: string;
  title: string;
  kind: 'file' | 'bundle';
  status: 'draft' | 'active';
  price: { amount: number; currency: 'PLN'; compareAt?: number } | null;
  leadMagnet?: boolean;
  /** The sale ended a day before seeding: the product is active, but not for sale. */
  saleEnded?: boolean;
  /** A promo running from a day before seeding to a week after (ADR 0035). */
  promo?: number;
  /** A cover image and a long description (ADR 0035). */
  cover?: boolean;
  /** Archived after seeding: off the list, its buyers keep access (ADR 0035). */
  archived?: boolean;
}

export interface QaCoupon {
  code: string;
  status: 'scheduled' | 'active' | 'expired';
}

export const QA = {
  password: DEMO.password,
  akademia: DEMO.organization,
  studio: { name: 'Studio Bartka', slug: 'studio-bartka' },
  /** Every account the seed makes, all with `password`. */
  accounts: [
    { role: 'owner', platform: 'akademia', name: DEMO.name, email: DEMO.email },
    { role: 'student', platform: 'akademia', name: DEMO.student.name, email: DEMO.student.email },
    { role: 'student', platform: 'akademia', name: 'Ewa Nowak', email: 'ewa@example.com' },
    { role: 'student', platform: 'akademia', name: 'Jan Wiśniewski', email: 'jan@example.com' },
    { role: 'student', platform: 'akademia', name: 'Ola Zielińska', email: 'ola@example.com' },
    { role: 'owner', platform: 'studio', name: 'Bartek Lewandowski', email: 'bartek@example.com' },
    { role: 'student', platform: 'studio', name: 'Karolina Wójcik', email: 'karolina@example.com' },
  ],
  courses: [
    {
      slug: 'nawyki-w-30-dni',
      title: 'Nawyki w 30 dni',
      status: 'published',
      visibility: 'public',
      price: { amount: 19_900, currency: 'PLN', compareAt: 29_900 },
    },
    {
      slug: 'poranna-rutyna',
      title: 'Poranna rutyna',
      status: 'published',
      visibility: 'public',
      price: { amount: 9_900, currency: 'PLN', installments: 3 },
    },
    {
      slug: 'habits-in-english',
      title: 'Habits in English',
      status: 'published',
      visibility: 'public',
      price: { amount: 4_900, currency: 'EUR' },
    },
    {
      slug: 'grupa-mentoringowa',
      title: 'Grupa mentoringowa',
      status: 'published',
      visibility: 'private',
      price: null,
    },
    {
      slug: 'szkic-kursu',
      title: 'Szkic kursu',
      status: 'draft',
      visibility: 'public',
      price: null,
    },
  ] satisfies QaCourse[],
  products: [
    {
      slug: 'ebook-nawyki',
      title: 'E-book: Nawyki',
      kind: 'file',
      status: 'active',
      price: { amount: 4_900, currency: 'PLN' },
    },
    {
      slug: 'checklista-poranna',
      title: 'Checklista poranna',
      kind: 'file',
      status: 'active',
      price: { amount: 0, currency: 'PLN' },
      leadMagnet: true,
    },
    {
      slug: 'pakiet-nawyki',
      title: 'Pakiet: kurs + e-book',
      kind: 'bundle',
      status: 'active',
      price: { amount: 22_900, currency: 'PLN', compareAt: 24_800 },
    },
    {
      slug: 'kalendarz-2026',
      title: 'Kalendarz nawyków 2026',
      kind: 'file',
      status: 'active',
      price: { amount: 3_900, currency: 'PLN' },
      saleEnded: true,
    },
    {
      slug: 'warsztat-promocja',
      title: 'Warsztat: planowanie tygodnia',
      kind: 'file',
      status: 'active',
      price: { amount: 9_900, currency: 'PLN' },
      promo: 5_900,
      cover: true,
    },
    {
      slug: 'poradnik-archiwum',
      title: 'Poradnik 2025 (archiwum)',
      kind: 'file',
      status: 'active',
      price: { amount: 2_900, currency: 'PLN' },
      archived: true,
    },
    {
      slug: 'audiobook-szkic',
      title: 'Audiobook (szkic)',
      kind: 'file',
      status: 'draft',
      price: { amount: 5_900, currency: 'PLN' },
    },
  ] satisfies QaProduct[],
  coupons: [
    { code: 'JESIEN20', status: 'active' },
    { code: 'KWOTA50', status: 'active' },
    { code: 'VIP100', status: 'active' },
    { code: 'EBOOK10', status: 'active' },
    { code: 'ZIMA15', status: 'scheduled' },
    { code: 'STARY10', status: 'expired' },
  ] satisfies QaCoupon[],
  seller: {
    kind: 'sole_trader',
    name: 'Anna Kowalska Coaching',
    // A valid NIP checksum, issued to no one.
    taxId: '1234563218',
    vatStatus: 'exempt',
    street: 'ul. Przykładowa 1',
    postalCode: '00-001',
    city: 'Warszawa',
  },
} as const;

export function daysFrom(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

/** `YYYY-MM-DD` of a date in UTC. */
export function calendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
