import type { NextConfig } from 'next';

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
  transpilePackages: ['@openeduro/auth'],
};

export default nextConfig;
