import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_STARTS_PER_EMAIL,
  CHECKOUT_STARTS_PER_WINDOW,
  COUPON_TRIES_PER_WINDOW,
  clientOf,
  takeClaim,
} from './claim-limit';

describe('takeClaim', () => {
  it('lets ten free claims an hour through from one client, then waits', () => {
    const client = `client-${Math.random()}`;
    const start = 1_800_000_000_000;
    for (let index = 0; index < 10; index += 1) expect(takeClaim(client, start + index)).toBe(true);
    expect(takeClaim(client, start + 11)).toBe(false);
    // Several at once count as many, all or none.
    expect(takeClaim(`many-${client}`, start, 10, 6)).toBe(true);
    expect(takeClaim(`many-${client}`, start, 10, 5)).toBe(false);
    expect(takeClaim(`many-${client}`, start, 10, 4)).toBe(true);
    expect(takeClaim(`other-${client}`, start + 11)).toBe(true);
    expect(takeClaim(client, start + 60 * 60 * 1000 + 1)).toBe(true);
  });
});

describe('clientOf', () => {
  it('takes the address the proxy added, not the ones a client wrote before it', () => {
    expect(clientOf('1.2.3.4, 10.0.0.1, 203.0.113.9')).toBe('203.0.113.9');
    expect(clientOf(' 203.0.113.9 ')).toBe('203.0.113.9');
    expect(clientOf(null)).toBe('unknown');
    expect(clientOf('')).toBe('unknown');
  });
});

describe('takeClaim with a limit of its own', () => {
  it('counts each key on its own, up to the limit it is given', () => {
    const client = `client-${Math.random()}`;
    const start = 1_800_000_000_000;
    for (let index = 0; index < 30; index += 1) {
      expect(takeClaim(`coupon:${client}`, start + index, COUPON_TRIES_PER_WINDOW)).toBe(true);
    }
    expect(takeClaim(`coupon:${client}`, start + 31, COUPON_TRIES_PER_WINDOW)).toBe(false);
    // Free claims of the same client are counted apart.
    expect(takeClaim(client, start + 31)).toBe(true);
    expect(COUPON_TRIES_PER_WINDOW).toBe(30);
    expect(CHECKOUT_STARTS_PER_WINDOW).toBe(20);
    expect(CHECKOUT_STARTS_PER_EMAIL).toBe(10);
  });
});
