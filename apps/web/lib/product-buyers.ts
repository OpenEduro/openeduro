// Browser-safe: the buyers screen of a product (ADR 0035, mockup ProductBuyers) imports this file for its search,
// its dialog's checks and its refusals; the CSV route for the export. Types only from the modules.
import type { AccessSource } from '@openeduro/products/rules';
import { calendarDay } from './calendar';
import { errorNamed } from './course-forms';
import { CSV_BOM, csvRow } from './csv';
import { isStudentEmail } from './student-forms';

/** A buyer as the server sends them to the screen: dates as ISO strings. */
export interface BuyerView {
  accessId: string;
  userId: string;
  name: string;
  email: string;
  source: AccessSource;
  grantedAt: string;
  accessUntil: string | null;
  /** The latest payment for the product; null for access given by hand or for free. */
  payment: { amount: number; currency: string; orderId: string; givesAccess: boolean } | null;
}

/** Lower case without Polish letters, so "lecka" finds "Łęcka". */
function folded(text: string): string {
  return text
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

/** The buyers whose name or email holds the search; all of them without one. */
export function matchingBuyers<B extends Pick<BuyerView, 'name' | 'email'>>(
  buyers: readonly B[],
  query: string,
): B[] {
  const term = folded(query.trim());
  if (!term) return [...buyers];
  return buyers.filter((buyer) => folded(`${buyer.name} ${buyer.email}`).includes(term));
}

/**
 * "Odbierz dostęp" is for access given by hand or for free that no order pays for: someone given the product may have
 * bought it since, and what is paid for ends only with its refund (ADR 0038).
 */
export function canRevoke({ source, payment }: Pick<BuyerView, 'source' | 'payment'>): boolean {
  return source !== 'purchase' && !payment?.givesAccess;
}

export type GrantError = 'required' | 'email';

/** "Przyznaj dostęp": one plain email, as the auth module accepts it for a new student. */
export function grantErrors(values: { email: string }): { email?: GrantError } {
  const email = values.email.trim();
  if (email === '') return { email: 'required' };
  return isStudentEmail(email) ? {} : { email: 'email' };
}

export type BuyerNotice =
  'notRevocable' | 'notFound' | 'hasAccess' | 'tooMany' | 'tooManyGrants' | 'unexpected';

const NOTICES: Readonly<Record<string, BuyerNotice>> = {
  'not-revocable': 'notRevocable',
  'not-found': 'notFound',
  'has-access': 'hasAccess',
};

/** What a refused buyers action shows. */
export function buyerFailure(error: unknown): BuyerNotice {
  const code = (errorNamed(error, 'ProductError') ?? errorNamed(error, 'StudentAccessError'))?.code;
  return (typeof code === 'string' && NOTICES[code]) || 'unexpected';
}

export interface BuyersCsvLabels {
  header: readonly string[];
  source: (source: AccessSource) => string;
  /** Access without an end. */
  lifetime: string;
}

/** "Eksport CSV" of the buyers: who, how, since and until when (days of the platform), and what they paid. */
export function buyersCsv(
  buyers: readonly BuyerView[],
  labels: BuyersCsvLabels,
  timeZone: string,
): string {
  const lines = buyers.map((buyer) =>
    csvRow([
      buyer.name,
      buyer.email,
      labels.source(buyer.source),
      calendarDay(new Date(buyer.grantedAt), timeZone),
      buyer.accessUntil ? calendarDay(new Date(buyer.accessUntil), timeZone) : labels.lifetime,
      buyer.payment ? (buyer.payment.amount / 100).toFixed(2) : '',
      buyer.payment?.currency ?? '',
    ]),
  );
  return `${CSV_BOM}${csvRow(labels.header)}${lines.join('')}`;
}
