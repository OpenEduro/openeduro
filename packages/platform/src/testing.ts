import type { TenantContext } from './module';
import {
  UsageLimitReached,
  type LimitDecision,
  type LimitedCreation,
  type UsageGate,
} from './usage-limits';

/**
 * For module tests only (`@openeduro/platform/testing`): a gate that refuses every creation, as a hosted edition at
 * its limit would. The open-source app never refuses, so without this a module's handling of `UsageLimitReached`
 * would go untested (ADR 0018).
 */
export function refusingUsageGate({ used, limit }: { used: number; limit: number }): UsageGate {
  return {
    // Whatever the tenant: the context is not needed to refuse.
    async assertCanCreate(...[, kind, amount = 1]: [TenantContext, LimitedCreation, number?]) {
      throw new UsageLimitReached({ kind, amount }, used, limit);
    },
    async canCreate(): Promise<LimitDecision> {
      return { allowed: false, used, limit };
    },
  };
}
