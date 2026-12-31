import { describe, expect, it } from 'vitest';
import {
  CART_MAX,
  addToCart,
  checkoutHref,
  parseAdd,
  parseCoupon,
  readCart,
  readWaitingCode,
  removeFromCart,
  writeCart,
  writeWaitingCode,
} from './cart';

const COURSE = { kind: 'course', id: '0b9f6c3e-5d8a-4c55-9a9e-3f2d1c0b7a61' } as const;
const EBOOK = { kind: 'product', id: '6f1c2b8e-1d2a-4f0b-8c3e-2a9d7b6e5c41' } as const;

/** A storage like the browser's, in memory. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

describe('the cart in the browser (PLAN 3, ADR 0032)', () => {
  it('keeps kinds and ids only, each once, up to the limit', () => {
    let cart = addToCart([], COURSE);
    cart = addToCart(cart, EBOOK);
    cart = addToCart(cart, COURSE);
    expect(cart).toEqual([COURSE, EBOOK]);
    expect(removeFromCart(cart, COURSE)).toEqual([EBOOK]);

    let full: ReturnType<typeof addToCart> = [];
    for (let index = 0; index < CART_MAX + 5; index += 1) {
      full = addToCart(full, {
        kind: 'product',
        id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      });
    }
    expect(full).toHaveLength(CART_MAX);
  });

  it('reads what it saved, and nothing it did not: no prices, no strangers, no broken data', () => {
    const storage = memoryStorage();
    writeCart(storage, [COURSE, EBOOK]);
    expect(readCart(storage)).toEqual([COURSE, EBOOK]);
    expect(JSON.parse(storage.values.values().next().value ?? '')).toEqual([COURSE, EBOOK]);

    for (const saved of [
      'not json',
      '{"kind":"course"}',
      JSON.stringify([
        { ...COURSE, price: 1 },
        { kind: 'coupon', id: COURSE.id },
        { kind: 'course', id: 'x' },
      ]),
    ]) {
      const broken = memoryStorage();
      broken.setItem([...storage.values.keys()][0] ?? '', saved);
      expect(readCart(broken)).toEqual(saved.includes('price') ? [COURSE] : []);
    }
    expect(readCart(memoryStorage())).toEqual([]);
  });

  it('reads a code from the address, and keeps it while the cart is empty (ADR 0053)', () => {
    expect(parseCoupon(' ab2cd3ef4g ')).toBe('AB2CD3EF4G');
    for (const value of [null, '', 'x', 'dwa słowa', 'A'.repeat(21), '<b>']) {
      expect(parseCoupon(value)).toBeNull();
    }

    expect(checkoutHref({ coupon: 'AB2CD3EF4G' })).toBe('/checkout?coupon=AB2CD3EF4G');
    expect(checkoutHref({ coupon: 'AB2', add: { kind: 'course', slug: 'fala' } })).toBe(
      '/checkout?add=course:fala&coupon=AB2',
    );

    const storage = memoryStorage();
    expect(readWaitingCode(storage)).toBeNull();
    writeWaitingCode(storage, 'AB2CD3EF4G');
    expect(readWaitingCode(storage)).toBe('AB2CD3EF4G');
    expect(readCart(storage)).toEqual([]);
    writeWaitingCode(storage, null);
    expect(readWaitingCode(storage)).toBeNull();
  });

  it('reads an item to add from the address: its kind and address', () => {
    expect(parseAdd('course:pewnosc-siebie')).toEqual({
      kind: 'course',
      address: 'pewnosc-siebie',
    });
    expect(parseAdd('product:ebook-30-dni')).toEqual({ kind: 'product', address: 'ebook-30-dni' });
    for (const value of [null, '', 'course', 'coupon:x', 'course:Not Valid', 'course:a/b']) {
      expect(parseAdd(value)).toBeNull();
    }
  });
});
