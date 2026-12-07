/** Amounts and dates on documents (ADR 0033). Amounts are integer minor units (invariant 8). */

const BASIS_POINTS = 10_000;

const compareBig = (a: bigint, b: bigint): number => (a > b ? 1 : a < b ? -1 : 0);

/**
 * Splits `amount` over `weights` in proportion, by the largest remainder: the parts sum to `amount` exactly, and ties
 * go to the earlier weight. A part never exceeds its weight while `amount` is at most the weights' sum.
 */
export function allocate(amount: number, weights: readonly number[]): number[] {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new RangeError('The amount must be a whole number ≥ 0');
  }
  if (weights.some((weight) => !Number.isInteger(weight) || weight < 0)) {
    throw new RangeError('Weights must be whole numbers ≥ 0');
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount === 0) return weights.map(() => 0);
  if (total === 0) throw new RangeError('Nothing to split the amount over');
  // The quota of each weight is amount × weight / total, in BigInt: the product can pass 2^53, where floating point
  // would round it and misorder the remainders.
  const sum = BigInt(total);
  const products = weights.map((weight) => BigInt(amount) * BigInt(weight));
  const quotas = products.map((product) => product / sum);
  const remainders = products.map((product, index) => product - (quotas[index] ?? 0n) * sum);
  const floors = quotas.map(Number);
  let left = amount - floors.reduce((added, part) => added + part, 0);
  const order = weights
    .map((_, index) => index)
    .sort((a, b) => compareBig(remainders[b] ?? 0n, remainders[a] ?? 0n) || a - b);
  const parts = [...floors];
  for (const index of order) {
    if (left === 0) break;
    parts[index] = (parts[index] ?? 0) + 1;
    left -= 1;
  }
  return parts;
}

/**
 * The net amount of a gross one at a rate in basis points (23% = 2300), rounded half up; `zw` (null) has no VAT.
 * inFakt's corrections take net amounts only (ADR 0033).
 */
export function netFromGross(gross: number, percentBasisPoints: number | null): number {
  if (!percentBasisPoints) return gross;
  const divisor = BASIS_POINTS + percentBasisPoints;
  return Math.floor((2 * gross * BASIS_POINTS + divisor) / (2 * divisor));
}

/** Minor units as a decimal amount with two places, e.g. 49700 → `497.00`. */
export function formatAmount(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const absolute = Math.abs(minor);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

/** The calendar day (`YYYY-MM-DD`) of a moment in a time zone, e.g. the sell date in the platform's time zone. */
export function localDate(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => {
    const value = parts.find((each) => each.type === type)?.value;
    // A document is never dated with a broken day.
    if (!value) throw new RangeError(`No ${type} in the calendar day of ${timeZone}`);
    return value;
  };
  return `${part('year')}-${part('month')}-${part('day')}`;
}
