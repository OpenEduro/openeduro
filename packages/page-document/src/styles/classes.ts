import { sanitizeStyles, type Styles } from './model';

/**
 * Reusable classes (PLAN 1.10 B4, ADR 0026): a page keeps its classes, each a name and styles per device and state as
 * a block's (ADR 0020); a block lists the ids of the classes it uses. A class compiles to `.oe-class-<id>`, written
 * before the blocks' own rules, so a block's own value wins over its classes. A stored page is untrusted: only ids
 * matching `CLASS_ID` ever reach the HTML or the stylesheet.
 */

export const CLASS_LIMITS = { classes: 200, name: 40, perBlock: 20 } as const;

export const CLASS_ID = /^[a-z0-9]{1,16}$/;

export interface StyleClass {
  id: string;
  name: string;
  styles: Styles;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (record: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * Classes already read, by the stored list itself: the editor compiles the page and draws its panel on every change,
 * and Puck keeps an unchanged list as the same array.
 */
const read = new WeakMap<readonly unknown[], StyleClass[]>();

/** A page's classes from its stored root: valid ids once, a name cut to the limit, checked styles. */
export function sanitizeClasses(raw: unknown): StyleClass[] {
  if (!Array.isArray(raw)) return [];
  const known = read.get(raw);
  if (known) return known;
  const classes = readClasses(raw);
  read.set(raw, classes);
  return classes;
}

function readClasses(raw: readonly unknown[]): StyleClass[] {
  const classes: StyleClass[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (classes.length >= CLASS_LIMITS.classes) break;
    if (!isRecord(item)) continue;
    const id = own(item, 'id');
    const name = own(item, 'name');
    if (typeof id !== 'string' || !CLASS_ID.test(id) || ids.has(id) || typeof name !== 'string') {
      continue;
    }
    const trimmed = Array.from(name.trim()).slice(0, CLASS_LIMITS.name).join('');
    if (!trimmed) continue;
    ids.add(id);
    classes.push({ id, name: trimmed, styles: sanitizeStyles(own(item, 'styles')) });
  }
  return classes;
}

/** The classes a block uses: valid ids once, of the page's classes when they are given, within the limit. */
export function blockClassIds(raw: unknown, known?: ReadonlySet<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  for (const id of raw) {
    if (ids.length >= CLASS_LIMITS.perBlock) break;
    if (typeof id !== 'string' || !CLASS_ID.test(id) || ids.includes(id)) continue;
    if (known && !known.has(id)) continue;
    ids.push(id);
  }
  return ids;
}

export const classNameOf = (id: string): string => `oe-class-${id}`;

/** A block's own class name followed by its classes' names. */
export const withClasses = (base: string, classes: unknown): string =>
  [base, ...blockClassIds(classes).map(classNameOf)].join(' ');

/** An id for a new class, which none of the page's classes has. */
export function newClassId(existing: ReadonlySet<string>): string {
  for (;;) {
    const id = Math.random().toString(36).slice(2, 10);
    if (CLASS_ID.test(id) && !existing.has(id)) return id;
  }
}
