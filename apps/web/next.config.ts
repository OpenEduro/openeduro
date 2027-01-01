import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Next.js only reads `.env` files from apps/web; the repository keeps one `.env` at the root.
// Variables already set in the environment win.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The auth screens carry tokens in their URLs (reset links) and take passwords: never send their URL as a
  // Referer, and never let another site frame them (ADR 0009 follow-up, PLAN 1.2b).
  async headers() {
    return [
      {
        source: '/:page(login|register|forgot-password|new-password)',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        source: '/login/two-factor',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // The panel changes passwords, 2FA and deletes the platform: no other site may frame it (PLAN 1.7).
      { source: '/admin/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
      // The student area is private: search engines skip it, and no other site frames its sign-in (ADR 0028).
      {
        source: '/learn/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // A certificate's public page shows a student's name to whoever has its link (ADR 0057): search engines skip it,
      // and its address, which is that link, goes nowhere else.
      {
        source: '/c/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      // The checkout takes payments and its ThankYou page shows the order (PLAN 3): no other site frames them, and
      // search engines skip them.
      {
        source: '/:page(checkout|thank-you)/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      // Paying for a meeting and confirming one (ADR 0058): their addresses hold the meeting's secret. Stripe's form on
      // the first gets the site's name alone; from the second nothing goes anywhere.
      {
        source: '/booking/:page(pay|confirm)/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        source: '/booking/confirm',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // The student area's sign-in screens carry tokens in their URLs, like the creator's.
      {
        source: '/learn/:page(login|forgot-password|new-password)',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // The link that confirms deleting an account (ADR 0041).
      {
        source: '/learn/account/delete',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      // The link that takes a person off marketing emails (ADR 0054).
      {
        source: '/learn/unsubscribe',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
    ];
  },
  // A page's draft travels in a server action: up to 1,000,000 bytes of JSON in UTF-8 (ADR 0027), more than the 1 MB
  // default once encoded.
  experimental: { serverActions: { bodySizeLimit: '2mb' } },
  transpilePackages: [
    '@openeduro/app',
    '@openeduro/assignments',
    '@openeduro/auth',
    '@openeduro/booking',
    '@openeduro/certificates',
    '@openeduro/comments',
    '@openeduro/design-tokens',
    '@openeduro/db',
    '@openeduro/enrolments',
    '@openeduro/files',
    '@openeduro/funnels',
    '@openeduro/i18n',
    '@openeduro/mailing',
    '@openeduro/organization',
    '@openeduro/page-document',
    '@openeduro/pages',
    '@openeduro/platform',
    '@openeduro/students',
    '@openeduro/consents',
    '@openeduro/theme-sdk',
    '@openeduro/ui',
    '@openeduro/video',
  ],
  // Database drivers and the ORM load optional modules at runtime; keep them out of the bundle.
  serverExternalPackages: [
    '@mikro-orm/core',
    '@mikro-orm/postgresql',
    '@mikro-orm/migrations',
    '@mikro-orm/sql',
    'kysely',
    'pg',
    'pg-boss',
    'pdfkit',
  ],
};

export default createNextIntlPlugin('./i18n/request.ts')(nextConfig);
