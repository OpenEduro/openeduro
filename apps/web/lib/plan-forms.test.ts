import { PaymentError } from '@openeduro/payments';
import { describe, expect, it } from 'vitest';
import { cancelFailure, planListHref, planListParams } from './plan-forms';

describe('the installments list (ADR 0039)', () => {
  it('reads the tab, search and page from the address, and writes them back', () => {
    const state = { tab: 'overdue', query: 'a&b', page: 2 } as const;
    expect(planListHref(state)).toBe('/admin/subscriptions?tab=overdue&q=a%26b&page=2');
    expect(planListParams({ tab: 'overdue', q: ' a&b ', page: '2' })).toEqual(state);
    expect(planListParams({ tab: 'trial', page: '-1' })).toEqual({
      tab: 'all',
      query: '',
      page: 1,
    });
    expect(planListHref({ tab: 'all', query: '', page: 1 })).toBe('/admin/subscriptions');
  });

  it('names the refusals the dialog explains', () => {
    expect(cancelFailure(new PaymentError('not-cancelable'))).toBe('not-cancelable');
    expect(cancelFailure(new PaymentError('not-found'))).toBe('unexpected');
    expect(cancelFailure(new Error('x'))).toBe('unexpected');
  });
});
