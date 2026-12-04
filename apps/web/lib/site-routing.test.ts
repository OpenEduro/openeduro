import { describe, expect, it } from 'vitest';
import { SITE_SEGMENT, siteRewrite } from './site-routing';

const DOMAIN = 'kursy.example.com';

describe('site routing (PLAN 4 pages, ADR 0027)', () => {
  it('serves a platform address’s paths as its pages, robots rules and sitemap', () => {
    expect(siteRewrite('anna.kursy.example.com', '/', DOMAIN)).toBe(`/${SITE_SEGMENT}`);
    expect(siteRewrite('anna.kursy.example.com', '/kursy/pewnosc-siebie', DOMAIN)).toBe(
      `/${SITE_SEGMENT}/kursy/pewnosc-siebie`,
    );
    expect(siteRewrite('Anna.Kursy.Example.com', '/o-mnie', DOMAIN)).toBe(
      `/${SITE_SEGMENT}/o-mnie`,
    );
    expect(siteRewrite('anna.kursy.example.com', '/robots.txt', DOMAIN)).toBe(
      `/${SITE_SEGMENT}/robots.txt`,
    );
    expect(siteRewrite('anna.kursy.example.com', '/sitemap.xml', DOMAIN)).toBe(
      `/${SITE_SEGMENT}/sitemap.xml`,
    );
  });

  it('leaves the app’s own paths, files and other hosts alone', () => {
    for (const path of [
      '/learn',
      '/learn/login',
      '/api/auth/session',
      '/media/a/b',
      '/admin',
      '/_next/x.js',
      '/favicon.ico',
    ]) {
      expect(siteRewrite('anna.kursy.example.com', path, DOMAIN)).toBeNull();
    }
    expect(siteRewrite('kursy.example.com', '/o-mnie', DOMAIN)).toBeNull();
    expect(siteRewrite('a.b.kursy.example.com', '/o-mnie', DOMAIN)).toBeNull();
    expect(siteRewrite('evil.com', '/o-mnie', DOMAIN)).toBeNull();
    expect(siteRewrite('annakursy.example.com', '/o-mnie', DOMAIN)).toBeNull();
  });

  it('works with a port in the domain, as in development', () => {
    expect(siteRewrite('akademia-anny.localhost:3100', '/oferta', 'localhost:3100')).toBe(
      `/${SITE_SEGMENT}/oferta`,
    );
    expect(siteRewrite('localhost:3100', '/oferta', 'localhost:3100')).toBeNull();
  });

  it('never lets the internal segment be asked for directly', () => {
    expect(siteRewrite('anna.kursy.example.com', `/${SITE_SEGMENT}/o-mnie`, DOMAIN)).toBe('/404');
    expect(siteRewrite('kursy.example.com', `/${SITE_SEGMENT}`, DOMAIN)).toBe('/404');
  });
});
