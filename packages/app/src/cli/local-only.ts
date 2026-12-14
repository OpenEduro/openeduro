// The demo seeds create accounts with a published password: they only run for a local app.
import { authConfigFromEnv, type AuthConfig } from '@openeduro/auth';
import { loadRootEnv } from './load-env';

const REFUSAL =
  'The demo seeds create accounts with a published password; they only run for a local app (BETTER_AUTH_URL on localhost, NODE_ENV not production).';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Loads the root `.env` and answers with the auth settings, or exits when the app is not local. */
export function localAuthConfig(): AuthConfig {
  loadRootEnv();
  if (process.env.NODE_ENV === 'production') {
    console.error(REFUSAL);
    process.exit(1);
  }
  const config = authConfigFromEnv();
  if (!LOCAL_HOSTS.has(new URL(config.baseURL).hostname)) {
    console.error(REFUSAL);
    process.exit(1);
  }
  return config;
}
