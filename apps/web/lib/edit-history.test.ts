import { describe, expect, it } from 'vitest';
import { HISTORY_MAX, historyOf, record, redo, undo } from './edit-history';

describe('undo and redo of the funnel editor (ADR 0050)', () => {
  it('goes back and forth', () => {
    const changed = record(record(historyOf('a'), 'b'), 'c');
    const back = undo(undo(changed));
    expect(back.present).toBe('a');
    expect(undo(back)).toBe(back);
    expect(redo(redo(back)).present).toBe('c');
    expect(redo(changed)).toBe(changed);
  });

  it('forgets what was undone once something else changes', () => {
    const changed = record(undo(record(historyOf('a'), 'b')), 'x');
    expect(redo(changed)).toBe(changed);
    expect(undo(changed).present).toBe('a');
  });

  it('undoes typing in one field at once, and another field on its own', () => {
    let history = historyOf('');
    for (const text of ['l', 'le', 'lead']) history = record(history, text, 'tag:1');
    history = record(history, 'other', 'tag:2');
    expect(undo(history).present).toBe('lead');
    expect(undo(undo(history)).present).toBe('');
  });

  it('is not changed by the same value, and keeps a limited number of steps', () => {
    const start = historyOf(0);
    expect(record(start, 0)).toBe(start);
    let history = start;
    for (let value = 1; value <= HISTORY_MAX + 5; value += 1) history = record(history, value);
    expect(history.past).toHaveLength(HISTORY_MAX);
  });
});
