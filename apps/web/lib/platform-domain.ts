// A host name with an optional port, e.g. "openeduro.app" or "localhost:3000"; never a URL or a path.
const DOMAIN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/;

type Env = Record<string, string | undefined>;

function authHost(env: Env): string | undefined {
  try {
    return env.BETTER_AUTH_URL ? new URL(env.BETTER_AUTH_URL).host : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The domain under which platform addresses live (`anna.<domain>`), shown in onboarding (ADR 0014): PLATFORM_DOMAIN,
 * e.g. a hosted edition's domain, otherwise the host of BETTER_AUTH_URL.
 */
export function platformDomain(env: Env = process.env): string {
  const configured = env.PLATFORM_DOMAIN?.trim().toLowerCase();
  if (configured && DOMAIN.test(configured)) return configured;
  if (configured) {
    console.warn('PLATFORM_DOMAIN must be a host name such as kursy.example.com; ignoring it.');
  }
  return authHost(env) ?? 'localhost';
}
