// Browser-safe: the installments list and its dialog import this file, so it takes only the rules of payments.
import { PLAN_TAB_NAMES, type PlanState, type PlanTab } from '@openeduro/payments/rules';
import { errorNamed, searchTerm } from './course-forms';

// Mockup Subscriptions as "Raty" (ADR 0039): the list's address, and what a refused cancellation shows.

export const PLANS_PATH = '/admin/subscriptions';

export interface PlanListState {
  tab: PlanTab;
  query: string;
  page: number;
}

const single = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function planListParams(
  params: Record<string, string | string[] | undefined>,
): PlanListState {
  const page = Number.parseInt(single(params.page), 10);
  return {
    tab: PLAN_TAB_NAMES.find((name) => name === single(params.tab)) ?? 'all',
    query: searchTerm(single(params.q)),
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

export function planListHref({ tab, query, page }: PlanListState): string {
  const params = new URLSearchParams();
  if (tab !== 'all') params.set('tab', tab);
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `${PLANS_PATH}?${search}` : PLANS_PATH;
}

export const PLAN_BADGES: Record<PlanState, 'success' | 'warning' | 'danger' | 'neutral'> = {
  active: 'success',
  overdue: 'warning',
  suspended: 'danger',
  completed: 'neutral',
  canceled: 'neutral',
  refunded: 'neutral',
};

export type CancelNotice = 'not-cancelable' | 'not-ready' | 'stripe-unreachable' | 'unexpected';
const NOTICES: readonly CancelNotice[] = ['not-cancelable', 'not-ready', 'stripe-unreachable'];

/** What a refused cancellation shows above the dialog's fields. */
export function cancelFailure(error: unknown): CancelNotice {
  const code = errorNamed(error, 'PaymentError')?.code;
  return NOTICES.find((notice) => notice === code) ?? 'unexpected';
}
