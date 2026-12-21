import { studentBrand } from '@openeduro/app';
import { authConfigFromEnv, createAuth, type Auth } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import { getOrm } from './db';

// Kept on globalThis: Next.js re-evaluates modules on hot reload in development, and a new instance per reload
// would leak a Postgres pool each time.
const store = globalThis as typeof globalThis & { openeduroAuth?: Auth };

/** The app's Better Auth instance, created on first use so that `next build` needs no runtime secrets. */
export function getAuth(): Auth {
  store.openeduroAuth ??= createAuth({
    ...authConfigFromEnv(),
    // Students' emails sent from requests (sign-in link, reset, verification) in the platform's brand (ADR 0036).
    studentBrand: async (tenantId) =>
      withTenant(await getOrm(), tenantId, (em) => studentBrand({ em, tenantId })),
  });
  return store.openeduroAuth;
}

/** "Continue with Google" shows only when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set (ADR 0009). */
export function googleSignInEnabled(): boolean {
  return Boolean(getAuth().options.socialProviders?.google);
}
