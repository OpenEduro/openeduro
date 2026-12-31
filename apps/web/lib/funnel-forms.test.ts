import { FunnelError } from '@openeduro/funnels';
import { moveStep, templateDefinition, updateStep } from '@openeduro/funnels/edit';
import { FUNNEL_NAME_MAX_LENGTH, funnelProblems } from '@openeduro/funnels/rules';
import { describe, expect, it } from 'vitest';
import {
  WEEKDAYS,
  couponAmount,
  dayFromNow,
  fittingName,
  freshStepId,
  funnelFailure,
  funnelItemOf,
  funnelItemValue,
  funnelNameError,
  mergeProblems,
  noticeLinkOf,
  noticeLinkValue,
  offerOf,
  offerValue,
  stillRefused,
  unfinishedCount,
  waitMax,
  weekdayName,
  wholeNumber,
} from './funnel-forms';

const DEFINITION = templateDefinition('material-to-course');

describe('funnel forms (ADR 0050)', () => {
  it('ask for a name that fits', () => {
    expect(funnelNameError('  ')).toBe('required');
    expect(funnelNameError('x'.repeat(FUNNEL_NAME_MAX_LENGTH + 1))).toBe('maxLength');
    expect(funnelNameError(' Ebook ')).toBeUndefined();
    expect(funnelNameError(fittingName(`Kopia: ${'x'.repeat(200)}`))).toBeUndefined();
  });

  it('name an item in a select and read it back', () => {
    const item = { kind: 'course', id: 'abc' } as const;
    expect(funnelItemOf(funnelItemValue(item))).toEqual(item);
    expect(funnelItemOf(funnelItemValue(null))).toBeNull();
    expect(funnelItemOf('page:abc')).toBeNull();
  });

  it('name an offer: a page, or a course or product itself (ADR 0053)', () => {
    const item = { kind: 'product', id: 'abc' } as const;
    for (const offer of [
      { pageId: 'p1', item: null },
      { pageId: null, item },
      { pageId: null, item: null },
    ]) {
      expect(offerOf(offerValue(offer))).toEqual(offer);
    }
    expect(offerOf('page:')).toEqual({ pageId: null, item: null });
  });

  it('take only whole numbers in range', () => {
    expect(wholeNumber(' 7 ', 90)).toBe(7);
    for (const text of ['', '0', '91', '1.5', '-1', '1e1', 'dwa']) {
      expect(wholeNumber(text, 90)).toBeNull();
    }
    expect(waitMax('hours')).toBe(2160);
    expect(waitMax('days')).toBe(90);
  });

  it('take only amounts a coupon can hold (ADR 0053)', () => {
    expect(couponAmount('49,99')).toBe(4_999);
    expect(couponAmount('21474836,47')).toBe(2_147_483_647);
    for (const text of ['', '0', 'abc', '21474836,48', '30000000']) {
      expect(couponAmount(text)).toBeNull();
    }
  });

  it('give a new step an id of its own', () => {
    const ids = ['tag', 'wait', 'new'];
    expect(freshStepId(DEFINITION.steps, () => ids.shift() ?? '')).toBe('new');
  });
});

describe('what is unfinished', () => {
  it('keeps what the server refused until that step changes, not when it moves', () => {
    const refused = [
      { stepId: 'tag', code: 'mailing-missing' },
      { stepId: null, code: 'goal-gone' },
    ] as const;
    const moved = moveStep(DEFINITION, 'tag', { after: 'wait', branch: 'next' });
    expect(stillRefused(refused, DEFINITION, moved)).toEqual(refused);
    const changed = updateStep(DEFINITION, {
      id: 'tag',
      type: 'action',
      action: { kind: 'add-tag', tag: 'lead' },
      next: null,
    });
    expect(stillRefused(refused, DEFINITION, changed)).toEqual([refused[1]]);
    expect(
      stillRefused(refused, DEFINITION, { ...DEFINITION, goal: { kind: 'course', id: 'x' } }),
    ).toEqual([refused[0]]);
  });

  it('counts places, not problems', () => {
    const own = funnelProblems(DEFINITION);
    const all = mergeProblems(own, [...own, { stepId: 'page', code: 'page-unavailable' }]);
    expect(all).toHaveLength(own.length + 1);
    // The entry, two tags, the page and the condition.
    expect(unfinishedCount(all)).toBe(5);
  });
});

describe('a refused action', () => {
  it('is shown as what it is', () => {
    const problems = [{ stepId: null, code: 'no-steps' }] as const;
    expect(funnelFailure(new FunnelError('incomplete', problems))).toEqual({
      kind: 'incomplete',
      problems,
    });
    expect(funnelFailure(new FunnelError('conflict'))).toEqual({
      kind: 'notice',
      notice: 'conflict',
    });
    expect(funnelFailure(Object.assign(new Error(), { name: 'UsageLimitReached' }))).toEqual({
      kind: 'limit',
    });
    expect(funnelFailure(new Error('x'))).toEqual({ kind: 'notice', notice: 'unexpected' });
    expect(funnelFailure('x')).toEqual({ kind: 'notice', notice: 'unexpected' });
  });
});

describe('the forms of ADR 0054', () => {
  it('name where a button leads', () => {
    const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    for (const link of [{ kind: 'page', id } as const, { kind: 'course', id } as const]) {
      expect(noticeLinkOf(noticeLinkValue(link))).toEqual(link);
    }
    expect(noticeLinkOf('')).toBeNull();
    expect(noticeLinkOf('page:')).toBeNull();
    expect(noticeLinkValue(null)).toBe('');
  });

  it('name the days from Monday, and count them for the calendar', () => {
    expect(WEEKDAYS.map((day) => weekdayName(day, 'pl'))).toEqual([
      'poniedziałek',
      'wtorek',
      'środa',
      'czwartek',
      'piątek',
      'sobota',
      'niedziela',
    ]);
    expect(dayFromNow(366, new Date('2026-12-31T12:00:00Z'))).toBe('2028-01-01');
  });
});
