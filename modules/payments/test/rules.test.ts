import { describe, expect, it } from 'vitest';
import {
  accountStateOf,
  activeMethods,
  installmentAmounts,
  installmentsEnd,
  methodsFor,
  type StripeAccountView,
} from '../src/rules';

const account = (fields: Partial<StripeAccountView> = {}): StripeAccountView => ({
  id: 'acct_1',
  detailsSubmitted: true,
  chargesEnabled: true,
  payoutsEnabled: true,
  currentlyDue: [],
  pastDue: [],
  pendingVerification: [],
  disabledReason: null,
  capabilities: { card_payments: 'active', blik_payments: 'active', p24_payments: 'inactive' },
  ...fields,
});

describe('payment rules (PLAN 3, ADR 0030)', () => {
  it('maps a Stripe account to the mockup’s states', () => {
    expect(accountStateOf(null)).toBe('not-connected');
    expect(accountStateOf(account())).toBe('connected');
    expect(accountStateOf(account({ detailsSubmitted: false, chargesEnabled: false }))).toBe(
      'needs-action',
    );
    expect(
      accountStateOf(account({ chargesEnabled: false, currentlyDue: ['individual.id_number'] })),
    ).toBe('needs-action');
    expect(accountStateOf(account({ pastDue: ['external_account'] }))).toBe('needs-action');
    expect(
      accountStateOf(
        account({
          chargesEnabled: false,
          pendingVerification: ['individual.verification.document'],
          disabledReason: 'requirements.pending_verification',
        }),
      ),
    ).toBe('verifying');
    expect(accountStateOf(account({ chargesEnabled: false, disabledReason: 'under_review' }))).toBe(
      'verifying',
    );
  });

  it('offers only the methods whose capability is active, never BLIK or P24 for installments', () => {
    const view = account();
    expect(activeMethods(view)).toEqual(['card', 'blik']);
    expect(methodsFor(activeMethods(view), 'PLN', 1)).toEqual(['card', 'blik']);
    // BLIK takes PLN only; installments are paid by card.
    expect(methodsFor(activeMethods(view), 'EUR', 1)).toEqual(['card']);
    expect(methodsFor(['card', 'blik', 'p24'], 'PLN', 3)).toEqual(['card']);
    expect(methodsFor(['card', 'blik', 'p24'], 'EUR', 1)).toEqual(['card', 'p24']);
  });

  it('splits a price into equal monthly installments in minor units, the first taking the remainder', () => {
    expect(installmentAmounts(49_700, 1)).toEqual([49_700]);
    expect(installmentAmounts(49_700, 3)).toEqual([16_568, 16_566, 16_566]);
    expect(installmentAmounts(60_000, 4)).toEqual([15_000, 15_000, 15_000, 15_000]);
    expect(installmentAmounts(49_700, 3).reduce((sum, part) => sum + part, 0)).toBe(49_700);
  });
});

describe('installmentsEnd', () => {
  it('ends a plan halfway into the month after its last installment, whatever the month’s length', () => {
    // Started on the 31st: Stripe renews on the last day of shorter months; the 7th renewal (28 Feb) never comes.
    expect(installmentsEnd(new Date('2026-08-31T10:00:00Z'), 6)).toEqual(
      new Date('2027-02-15T10:00:00Z'),
    );
    expect(installmentsEnd(new Date('2026-01-31T10:00:00Z'), 2)).toEqual(
      new Date('2026-03-15T10:00:00Z'),
    );
    expect(installmentsEnd(new Date('2026-01-15T10:00:00Z'), 3)).toEqual(
      new Date('2026-03-30T10:00:00Z'),
    );
  });
});
