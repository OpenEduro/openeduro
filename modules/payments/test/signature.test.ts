import { describe, expect, it } from 'vitest';
import { signStripePayload, verifyStripeSignature } from '../src/signature';

const SECRET = 'whsec_test_secret';
const BODY = '{"id":"evt_1","type":"account.updated"}';
const NOW = 1_800_000_000;

describe('Stripe webhook signatures (invariant 11)', () => {
  it('accepts a body signed with the endpoint’s secret within five minutes', () => {
    const header = signStripePayload(BODY, SECRET, NOW);
    expect(verifyStripeSignature(BODY, header, SECRET, NOW)).toBe(true);
    expect(verifyStripeSignature(BODY, header, SECRET, NOW + 299)).toBe(true);
  });

  it('accepts any of several signatures (a secret being rolled)', () => {
    const good = signStripePayload(BODY, SECRET, NOW).split(',')[1];
    expect(verifyStripeSignature(BODY, `t=${NOW},v1=${'0'.repeat(64)},${good}`, SECRET, NOW)).toBe(
      true,
    );
  });

  it('refuses another body, another secret, an old or future timestamp, and malformed headers', () => {
    const header = signStripePayload(BODY, SECRET, NOW);
    expect(verifyStripeSignature(`${BODY} `, header, SECRET, NOW)).toBe(false);
    expect(verifyStripeSignature(BODY, header, 'whsec_other', NOW)).toBe(false);
    expect(verifyStripeSignature(BODY, header, SECRET, NOW + 301)).toBe(false);
    expect(verifyStripeSignature(BODY, header, SECRET, NOW - 301)).toBe(false);
    for (const bad of ['', 't=abc,v1=00', `v1=${'a'.repeat(64)}`, `t=${NOW}`, `t=${NOW},v1=zz`]) {
      expect(verifyStripeSignature(BODY, bad, SECRET, NOW)).toBe(false);
    }
    expect(verifyStripeSignature(BODY, null, SECRET, NOW)).toBe(false);
  });
});
