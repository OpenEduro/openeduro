import { describe, expect, it } from 'vitest';
import { uploadOrigins } from '../src/upload-origins';

describe('the addresses that may send files to storage (ADR 0025, 0056)', () => {
  it('are the app, and every student area of its domain', () => {
    expect(
      uploadOrigins({
        BETTER_AUTH_URL: 'https://app.example.com/',
        PLATFORM_DOMAIN: 'Kursy.example.com',
      }),
    ).toEqual(['https://app.example.com', 'https://*.kursy.example.com']);
  });

  it('are the app alone when it serves the student area itself, and those added by hand', () => {
    expect(
      uploadOrigins({ BETTER_AUTH_URL: 'http://localhost:3000', PLATFORM_DOMAIN: '' }),
    ).toEqual(['http://localhost:3000']);
    expect(
      uploadOrigins({
        BETTER_AUTH_URL: 'http://localhost:3000',
        PLATFORM_DOMAIN: 'localhost:3000',
        S3_CORS_ORIGINS: 'http://localhost:3101/, http://localhost:3000',
      }),
    ).toEqual(['http://localhost:3000', 'http://*.localhost:3000', 'http://localhost:3101']);
  });

  it('need the app’s address', () => {
    expect(() => uploadOrigins({})).toThrow('BETTER_AUTH_URL');
  });
});
