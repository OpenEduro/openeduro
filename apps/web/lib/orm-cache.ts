/** An ORM opened for one copy of the installed entities. */
export interface OrmEntry<T> {
  entities: readonly object[];
  orm: Promise<T>;
}

const sameObjects = (a: readonly object[], b: readonly object[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * The ORM of this copy of the entities, opened on first use. An ORM only knows the entity objects it was created with,
 * and there are several copies: route handlers are bundled apart from the pages, and a hot reload of one module in
 * development makes new objects of its entities only. So a copy is told apart by every entity, not by its first one.
 * A failed attempt is forgotten: the next call tries again instead of failing until a restart.
 */
export function ormFor<T>(
  cache: OrmEntry<T>[],
  entities: readonly object[],
  open: () => Promise<T>,
): Promise<T> {
  const opened = cache.find((entry) => sameObjects(entry.entities, entities));
  if (opened) return opened.orm;
  const entry: OrmEntry<T> = { entities: [...entities], orm: open() };
  entry.orm.catch(() => {
    const index = cache.indexOf(entry);
    if (index !== -1) cache.splice(index, 1);
  });
  cache.push(entry);
  return entry.orm;
}
