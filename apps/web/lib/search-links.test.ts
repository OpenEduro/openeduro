import { describe, expect, it } from 'vitest';
import { searchHitHref } from './search-links';

describe('searchHitHref (links of the panel search, ADR 0023)', () => {
  it('opens a page in the builder', () => {
    expect(searchHitHref('pages', { kind: 'page', id: 'abc' })).toBe('/admin/pages/abc/edit');
  });

  it('opens a funnel in its editor', () => {
    expect(searchHitHref('funnels', { kind: 'funnel', id: 'abc' })).toBe('/admin/funnels/abc/edit');
  });

  it('opens a course in its editor', () => {
    expect(searchHitHref('courses', { kind: 'course', id: 'abc' })).toBe('/admin/courses/abc');
  });

  it('has no link for a hit the panel cannot open yet', () => {
    expect(searchHitHref('courses', { kind: 'lesson', id: 'abc' })).toBeNull();
    expect(searchHitHref('community', { kind: 'post', id: 'abc' })).toBeNull();
  });

  it('keeps an id from breaking out of its path', () => {
    expect(searchHitHref('courses', { kind: 'course', id: '../settings' })).toBe(
      '/admin/courses/..%2Fsettings',
    );
  });
});
