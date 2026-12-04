import { assertTransactionTenant, type TenantContext } from './module';
import type { Registry } from './registry';

/**
 * Things a creator creates that a hosted edition may limit (ADR 0018). Only creating something new can be limited:
 * watching, learning, students' access and everything that already exists are never part of this list
 * (CLAUDE.md invariant 9). `file` is counted in bytes, the rest one by one.
 */
export type LimitedCreation =
  'course' | 'product' | 'community' | 'page' | 'funnel' | 'file' | 'seat';

/** The kinds created one by one. */
export type CountedCreation = Exclude<LimitedCreation, 'file'>;

export interface CreationRequest {
  kind: LimitedCreation;
  /**
   * How much is being added: bytes for `file`, otherwise the number of things. Measured by the server, never taken
   * from what a client claims.
   */
  amount: number;
}

export type LimitDecision = { allowed: true } | { allowed: false; used: number; limit: number };

/**
 * The extension point a hosted edition implements in its own module (`defineModule({ usageLimits })`). The open-source
 * app installs none: a self-hosted installation is never limited.
 *
 * It is asked in the creating tenant's `withTenant()` transaction (the gate checks that `context.tenantId` is that
 * transaction's tenant) and counts through `context.em` and the modules' public functions. Two creations at the same
 * moment can both pass; a provider that needs an exact limit takes a lock in the transaction.
 */
export type UsageLimits = (
  context: TenantContext,
  request: CreationRequest,
) => Promise<LimitDecision>;

/**
 * Thrown before something is created past a hosted edition's limit; what exists keeps working. The message is for
 * logs: screens show their own translated text for `kind`.
 */
export class UsageLimitReached extends Error {
  readonly kind: LimitedCreation;
  readonly amount: number;
  readonly used: number;
  readonly limit: number;

  constructor({ kind, amount }: CreationRequest, used: number, limit: number) {
    super(`Usage limit reached for ${kind}: ${used} of ${limit} used, ${amount} more requested`);
    this.name = 'UsageLimitReached';
    this.kind = kind;
    this.amount = amount;
    this.used = used;
    this.limit = limit;
  }
}

/**
 * What a module's creating function receives (Phase 2 on) and awaits before it creates a limited thing, in the same
 * `withTenant()` transaction. Throws `UsageLimitReached` when the tenant may not add that much.
 */
export interface UsageGate {
  /** `count` things of `kind` (1 by default). */
  assertCanCreate(context: TenantContext, kind: CountedCreation, count?: number): Promise<void>;
  /** A file of `bytes`; the size is required, as a missing one would let any file pass a storage limit. */
  assertCanCreate(context: TenantContext, kind: 'file', bytes: number): Promise<void>;
  /**
   * Read-only: whether one more `kind` can be created now, for a list that shows the limit before the creator tries
   * (mockup `CourseList`). It never throws `UsageLimitReached`; creating still goes through `assertCanCreate`.
   */
  canCreate(context: TenantContext, kind: CountedCreation): Promise<LimitDecision>;
}

/** The gate over the installed modules: without a `usageLimits` provider it allows everything and asks nothing. */
export function usageGate(registry: Registry): UsageGate {
  return {
    async assertCanCreate(context: TenantContext, kind: LimitedCreation, amount = 1) {
      if (!Number.isSafeInteger(amount) || amount < 0) {
        throw new RangeError(`The amount of ${kind} to create must be a whole number, 0 or more`);
      }
      const limits = registry.usageLimits;
      // Nothing to limit: the open-source app, or nothing added (an empty file).
      if (!limits || amount === 0) return;
      assertTransactionTenant(
        context,
        'Check usage limits',
        'the check and the creation commit or roll back together',
      );
      const decision = await limits(context, { kind, amount });
      if (!decision.allowed) {
        throw new UsageLimitReached({ kind, amount }, decision.used, decision.limit);
      }
    },
    async canCreate(context: TenantContext, kind: CountedCreation) {
      const limits = registry.usageLimits;
      if (!limits) return { allowed: true };
      assertTransactionTenant(
        context,
        'Check usage limits',
        "the answer is about the transaction's tenant",
      );
      return limits(context, { kind, amount: 1 });
    },
  };
}
