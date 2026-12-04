import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSecretBox, secretBoxFromEnv } from '../src/index';

const key = () => randomBytes(32);

describe('secret box (ADR 0025: provider keys encrypted at rest)', () => {
  it('opens what it sealed for the same context, and never repeats a ciphertext', () => {
    const box = createSecretBox(key());

    const first = box.seal('bunny-api-key', 'video-account:t1:apiKey');
    const second = box.seal('bunny-api-key', 'video-account:t1:apiKey');

    expect(first).toMatch(/^v1\./);
    expect(first).not.toContain('bunny-api-key');
    expect(first).not.toBe(second);
    expect(box.open(first, 'video-account:t1:apiKey')).toBe('bunny-api-key');
    expect(box.open(second, 'video-account:t1:apiKey')).toBe('bunny-api-key');
  });

  it('refuses a value sealed for another context: a key copied to another platform or field does not open', () => {
    const box = createSecretBox(key());
    const sealed = box.seal('secret', 'video-account:t1:apiKey');

    expect(() => box.open(sealed, 'video-account:t2:apiKey')).toThrow();
    expect(() => box.open(sealed, 'video-account:t1:tokenKey')).toThrow();
  });

  it('refuses a changed ciphertext, another key and anything that is not a sealed value', () => {
    const box = createSecretBox(key());
    const sealed = box.seal('secret', 'c');
    const parts = sealed.split('.');
    const body = Buffer.from(parts[3] ?? '', 'base64url');
    body[0] = (body[0] ?? 0) ^ 1;
    const tampered = [...parts.slice(0, 3), body.toString('base64url')].join('.');

    expect(() => box.open(tampered, 'c')).toThrow();
    expect(() => createSecretBox(key()).open(sealed, 'c')).toThrow();
    expect(() => box.open('plain text', 'c')).toThrow();
    expect(() => box.open('v2.a.b.c', 'c')).toThrow();
    const shortTag = Buffer.from(parts[2] ?? '', 'base64url')
      .subarray(0, 4)
      .toString('base64url');
    expect(() => box.open([parts[0], parts[1], shortTag, parts[3]].join('.'), 'c')).toThrow();
  });

  it('needs a 32-byte key', () => {
    expect(() => createSecretBox(randomBytes(16))).toThrow(/32 bytes/);
  });
});

describe('secretBoxFromEnv', () => {
  const real = randomBytes(32).toString('base64');
  const placeholder = Buffer.from('dev-only-encryption-key-changeme').toString('base64');

  it('reads ENCRYPTION_KEY as 32 bytes of base64', () => {
    const box = secretBoxFromEnv({ ENCRYPTION_KEY: real });

    expect(box.open(box.seal('x', 'c'), 'c')).toBe('x');
  });

  it('refuses a missing key, a key of another length and text that is not base64', () => {
    expect(() => secretBoxFromEnv({})).toThrow(/ENCRYPTION_KEY is not set/);
    expect(() => secretBoxFromEnv({ ENCRYPTION_KEY: randomBytes(24).toString('base64') })).toThrow(
      /32 bytes/,
    );
    expect(() => secretBoxFromEnv({ ENCRYPTION_KEY: 'not base64 at all!' })).toThrow(/32 bytes/);
  });

  it('accepts the development placeholder outside production and refuses it in production', () => {
    expect(() => secretBoxFromEnv({ ENCRYPTION_KEY: placeholder })).not.toThrow();
    expect(() => secretBoxFromEnv({ ENCRYPTION_KEY: placeholder, NODE_ENV: 'production' })).toThrow(
      /placeholder/,
    );
    expect(() => secretBoxFromEnv({ ENCRYPTION_KEY: real, NODE_ENV: 'production' })).not.toThrow();
  });
});
