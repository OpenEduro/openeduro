import { describe, expect, it } from 'vitest';
import { SITE_SEGMENT, siteRewrite } from './site-routing';

const HOSTS = { platformDomain: 'kursy.example.com', appHost: 'app.example.com' };
const SINGLE = { platformDomain: null, appHost: 'kursy.example.com' };

describe('site routing (PLAN 4 pages, ADR 0027)', () => {
  it('serves a platform address’s paths as its pages, robots rules and sitemap', () => {
    expect(siteRewrite('anna.kursy.example.com', '/', HOSTS)).toBe(`/${SITE_SEGMENT}`);
    expect(siteRewrite('anna.kursy.example.com', '/kursy/pewnosc-siebie', HOSTS)).toBe(
      `/${SITE_SEGMENT}/kursy/pewnosc-siebie`,
    );
    expect(siteRewrite('Anna.Kursy.Example.com', '/o-mnie', HOSTS)).toBe(`/${SITE_SEGMENT}/o-mnie`);
    expect(siteRewrite('anna.kursy.example.com', '/robots.txt', HOSTS)).toBe(
      `/${SITE_SEGMENT}/robots.txt`,
    );
    expect(siteRewrite('anna.kursy.example.com', '/sitemap.xml', HOSTS)).toBe(
      `/${SITE_SEGMENT}/sitemap.xml`,
    );
  });

  it('leaves the app’s own paths, files and other hosts alone', () => {
    for (const path of [
      '/learn',
      '/learn/login',
      // The student's course and lesson pages, and their server actions, posted to the same paths (PLAN 2.3b).
      '/learn/courses/pewnosc-siebie',
      '/learn/courses/pewnosc-siebie/lessons/0b9f6c3e-5d8a-4c55-9a9e-3f2d1c0b7a61',
      '/api/auth/session',
      // The checkout and its ThankYou page (PLAN 3).
      '/checkout/pewnosc-siebie',
      '/thank-you',
      '/media/a/b',
      '/admin',
      '/_next/x.js',
      '/favicon.ico',
    ]) {
      expect(siteRewrite('anna.kursy.example.com', path, HOSTS)).toBeNull();
    }
    expect(siteRewrite('kursy.example.com', '/o-mnie', HOSTS)).toBeNull();
    expect(siteRewrite('app.example.com', '/o-mnie', HOSTS)).toBeNull();
    expect(siteRewrite('a.b.kursy.example.com', '/o-mnie', HOSTS)).toBeNull();
    expect(siteRewrite('evil.com', '/o-mnie', HOSTS)).toBeNull();
    expect(siteRewrite('annakursy.example.com', '/o-mnie', HOSTS)).toBeNull();
  });

  it('works with a port in the domain, as in development', () => {
    const local = { platformDomain: 'localhost:3100', appHost: 'localhost:3100' };
    expect(siteRewrite('akademia-anny.localhost:3100', '/oferta', local)).toBe(
      `/${SITE_SEGMENT}/oferta`,
    );
    expect(siteRewrite('localhost:3100', '/oferta', local)).toBeNull();
  });

  it('serves the pages on the app’s own address when platforms have no addresses of their own', () => {
    expect(siteRewrite('kursy.example.com', '/', SINGLE)).toBe(`/${SITE_SEGMENT}`);
    expect(siteRewrite('Kursy.Example.com', '/o-mnie', SINGLE)).toBe(`/${SITE_SEGMENT}/o-mnie`);
    expect(siteRewrite('kursy.example.com', '/admin/pages', SINGLE)).toBeNull();
    expect(siteRewrite('kursy.example.com', '/login', SINGLE)).toBeNull();
    expect(siteRewrite('anna.kursy.example.com', '/o-mnie', SINGLE)).toBeNull();
  });

  it('never lets the internal segment be asked for directly, written in any way, on any host', () => {
    for (const path of [
      `/${SITE_SEGMENT}/o-mnie`,
      `/${SITE_SEGMENT}`,
      '/%5Fsite/o-mnie',
      '/%5fsite',
      '/_%73ite/o-mnie',
    ]) {
      expect(siteRewrite('anna.kursy.example.com', path, HOSTS)).toBe('/404');
      expect(siteRewrite('app.example.com', path, HOSTS)).toBe('/404');
      expect(siteRewrite('kursy.example.com', path, SINGLE)).toBe('/404');
    }
  });

  it('leaves a malformed address to the app, which finds nothing there', () => {
    expect(siteRewrite('anna.kursy.example.com', '/%E0%A4%A', HOSTS)).toBeNull();
  });
});
