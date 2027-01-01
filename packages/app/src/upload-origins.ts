/**
 * The addresses whose pages send files straight to storage (bucket CORS, ADR 0025): the app's own, where creators
 * work, every student area under PLATFORM_DOMAIN, where students hand in their work (ADR 0056), and S3_CORS_ORIGINS
 * (comma-separated), e.g. a second e2e server. An S3 rule takes one `*` per address.
 */
export function uploadOrigins(env: Readonly<Record<string, string | undefined>>): string[] {
  if (!env.BETTER_AUTH_URL) throw new Error('BETTER_AUTH_URL is not set (see .env.example)');
  const app = new URL(env.BETTER_AUTH_URL);
  const domain = env.PLATFORM_DOMAIN?.trim().toLowerCase();
  const added = (env.S3_CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map((origin) => new URL(origin).origin);
  return [...new Set([app.origin, ...(domain ? [`${app.protocol}//*.${domain}`] : []), ...added])];
}
