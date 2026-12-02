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
  transpilePackages: [
    '@openeduro/app',
    '@openeduro/auth',
    '@openeduro/design-tokens',
    '@openeduro/db',
    '@openeduro/i18n',
    '@openeduro/platform',
    '@openeduro/ui',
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
  ],
};

export default createNextIntlPlugin('./i18n/request.ts')(nextConfig);
