import { describe, expect, it, vi } from 'vitest';
import { platformDomain } from './platform-domain';

describe('platformDomain (the domain under a platform address, ADR 0014)', () => {
  it('uses PLATFORM_DOMAIN when it is set', () => {
    expect(platformDomain({ PLATFORM_DOMAIN: 'Kursy.Example.com' })).toBe('kursy.example.com');
  });

  it('falls back to the host of BETTER_AUTH_URL, port included', () => {
    expect(platformDomain({ BETTER_AUTH_URL: 'http://localhost:3100' })).toBe('localhost:3100');
    expect(platformDomain({ BETTER_AUTH_URL: 'https://app.example.com' })).toBe('app.example.com');
  });

  it('ignores a malformed PLATFORM_DOMAIN with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const domain = platformDomain({
      PLATFORM_DOMAIN: 'https://evil.example/x',
      BETTER_AUTH_URL: 'http://localhost:3000',
    });

    expect(domain).toBe('localhost:3000');
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('says localhost when nothing is configured', () => {
    expect(platformDomain({})).toBe('localhost');
  });
});
