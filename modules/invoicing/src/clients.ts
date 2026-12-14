import { createFakturowniaClient } from './fakturownia';
import { localOverride } from './http';
import { createInfaktClient } from './infakt';
import type { ProviderClients } from './provider';
import { createWfirmaClient } from './wfirma';

/**
 * The invoicing services' clients for the app. `FAKTUROWNIA_API_URL`, `INFAKT_API_URL` and `WFIRMA_API_URL` replace a
 * service's address for the e2e stubs only: on this machine, or the process refuses to start (ADR 0033).
 */
export function invoicingClientsFromEnv(
  env: Record<string, string | undefined> = process.env,
): ProviderClients {
  return {
    fakturownia: createFakturowniaClient({ baseUrl: localOverride(env, 'FAKTUROWNIA_API_URL') }),
    infakt: createInfaktClient({ baseUrl: localOverride(env, 'INFAKT_API_URL') }),
    wfirma: createWfirmaClient({ baseUrl: localOverride(env, 'WFIRMA_API_URL') }),
  };
}
