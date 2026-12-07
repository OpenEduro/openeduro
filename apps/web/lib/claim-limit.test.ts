import { describe, expect, it } from 'vitest';
import { clientOf, takeClaim } from './claim-limit';

describe('takeClaim', () => {
  it('lets ten free claims an hour through from one client, then waits', () => {
    const client = `client-${Math.random()}`;
    const start = 1_800_000_000_000;
    for (let index = 0; index < 10; index += 1) expect(takeClaim(client, start + index)).toBe(true);
    expect(takeClaim(client, start + 11)).toBe(false);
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
