import { describe, expect, it, vi } from 'vitest';
import { ormFor, type OrmEntry } from './orm-cache';

const entity = (name: string) => ({ name });

describe('ormFor (one ORM per copy of the entities)', () => {
  it('reuses the ORM of the same entity objects, whatever array holds them', async () => {
    const cache: OrmEntry<string>[] = [];
    const [course, page] = [entity('Course'), entity('Page')];
    const open = vi.fn(() => Promise.resolve('orm'));
    const first = ormFor(cache, [course, page], open);
    expect(ormFor(cache, [course, page], open)).toBe(first);
    expect(open).toHaveBeenCalledTimes(1);
    await expect(first).resolves.toBe('orm');
  });

  it('opens another ORM when any entity is a new object, not only the first (a hot reload of one module)', () => {
    const cache: OrmEntry<string>[] = [];
    const course = entity('Course');
    const open = vi.fn(() => Promise.resolve('orm'));
    const before = ormFor(cache, [course, entity('Page')], open);
    const after = ormFor(cache, [course, entity('Page')], open);
    expect(after).not.toBe(before);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('keeps an ORM per copy: route handlers are bundled apart from the pages', () => {
    const cache: OrmEntry<string>[] = [];
    const pages = [entity('Course'), entity('Page')];
    const routes = [entity('Course'), entity('Page')];
    const open = vi.fn(() => Promise.resolve('orm'));
    const forPages = ormFor(cache, pages, open);
    const forRoutes = ormFor(cache, routes, open);
    expect(ormFor(cache, [...pages], open)).toBe(forPages);
    expect(ormFor(cache, [...routes], open)).toBe(forRoutes);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('opens a set that only shares its start with another one', () => {
    const cache: OrmEntry<string>[] = [];
    const course = entity('Course');
    const open = vi.fn(() => Promise.resolve('orm'));
    void ormFor(cache, [course], open);
    void ormFor(cache, [course, entity('Page')], open);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('forgets a failed attempt, so the next call tries again instead of failing until a restart', async () => {
    const cache: OrmEntry<string>[] = [];
    const entities = [entity('Course')];
    const open = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce('orm');
    await expect(ormFor(cache, entities, open)).rejects.toThrow('ECONNREFUSED');
    await expect(ormFor(cache, entities, open)).resolves.toBe('orm');
    expect(open).toHaveBeenCalledTimes(2);
  });
});
