import { describe, expect, it } from 'vitest';
import { cappedText } from './request-body';

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request('http://localhost/webhook', { method: 'POST', body, headers });

describe('cappedText', () => {
  it('reads a body up to the limit as UTF-8 text', async () => {
    expect(await cappedText(post('{"ok":"żółw"}'), 64)).toBe('{"ok":"żółw"}');
    expect(await cappedText(post(null), 64)).toBe('');
  });

  it('refuses a body past the limit, whatever its declared length says', async () => {
    expect(await cappedText(post('x'.repeat(65)), 64)).toBeNull();
    expect(await cappedText(post('x', { 'content-length': '100000' }), 64)).toBeNull();
    const chunked = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i += 1) controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    expect(
      await cappedText(
        new Request('http://localhost/webhook', {
          method: 'POST',
          body: chunked,
          duplex: 'half',
        } as RequestInit),
        64,
      ),
    ).toBeNull();
  });
});
