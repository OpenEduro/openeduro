import { describe, expect, it } from 'vitest';
import { loginCallback } from './login-callback';

describe('loginCallback (where the login page sends the user, ADR 0012)', () => {
  it.each(['/admin', '/admin/courses', '/admin/courses?page=2', '/admin?tab=x'])(
    'keeps the panel path %j',
    (path) => {
      expect(loginCallback(path)).toBe(path);
    },
  );

  it('returns the path as the browser resolves it', () => {
    expect(loginCallback('/admin/courses/../orders?x=1#top')).toBe('/admin/orders?x=1');
  });

  it.each([
    undefined,
    '',
    ['/admin/courses', '/admin/orders'],
    '/administrator',
    '/login',
    '//evil.example',
    'https://evil.example/admin',
    '/admin\\evil.example',
    '/admin/\t/evil.example',
    'javascript:alert(1)',
    // Dot segments that leave the panel once the browser resolves them (code review).
    '/admin/../new-password?token=x',
    '/admin/%2e%2e/register',
    '/admin/courses/../../login',
  ])('falls back to the dashboard for %j', (value) => {
    expect(loginCallback(value)).toBe('/admin');
  });
});
