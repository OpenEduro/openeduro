import type { TenantContext } from '@openeduro/platform';
import { z } from 'zod';
import { MessageOverride } from './entity';
import type { MessageOverrideValue, Messages } from './messages';

const MAX_VALUE_LENGTH = 5000;
/** Limits that keep a tenant's overrides cheap to load on every request (ADR 0011). */
export const OVERRIDE_LIMITS = { perTenant: 5000, locales: 20, depth: 6 } as const;

const LOCALE = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Locale like "pl" or "pt-BR"');
const NAMESPACE = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'Namespace like "web" or a module id');
const KEY = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/, 'Key like "home.title"');

const OVERRIDE = z.object({
  locale: LOCALE,
  namespace: NAMESPACE,
  key: KEY,
  value: z.string().max(MAX_VALUE_LENGTH),
});

export type OverrideInput = z.input<typeof OVERRIDE>;

/** Sets (creates or replaces) one override for the context's tenant, within the per-tenant limit. */
export async function setOverride(context: TenantContext, input: OverrideInput): Promise<void> {
  const override = OVERRIDE.parse(input);
  const existing = await context.em.count(MessageOverride, {
    locale: override.locale,
    namespace: override.namespace,
    key: override.key,
  });
  if (
    existing === 0 &&
    (await context.em.count(MessageOverride, {})) >= OVERRIDE_LIMITS.perTenant
  ) {
    throw new Error(`A tenant can have at most ${OVERRIDE_LIMITS.perTenant} text overrides`);
  }
  await context.em.upsert(
    MessageOverride,
    { ...override, tenantId: context.tenantId },
    { onConflictFields: ['tenantId', 'locale', 'namespace', 'key'] },
  );
}

export async function removeOverride(
  context: TenantContext,
  input: Omit<OverrideInput, 'value'>,
): Promise<void> {
  const { locale, namespace, key } = OVERRIDE.omit({ value: true }).parse(input);
  await context.em.nativeDelete(MessageOverride, { locale, namespace, key });
}

/** The tenant's overrides for one language, ready for `messagesFor()`. */
export async function listOverrides(
  context: TenantContext,
  locale: string,
): Promise<MessageOverrideValue[]> {
  const rows = await context.em.find(
    MessageOverride,
    { locale: LOCALE.parse(locale) },
    { fields: ['namespace', 'key', 'value'], orderBy: { namespace: 'asc', key: 'asc' } },
  );
  return rows.map(({ namespace, key, value }) => ({ namespace, key, value }));
}

/** Languages the tenant has overrides for, including languages the code does not ship. */
export async function listOverrideLocales(context: TenantContext): Promise<string[]> {
  const rows = await context.em
    .createQueryBuilder(MessageOverride)
    .select('locale', true)
    .orderBy({ locale: 'asc' })
    .execute<{ locale: string }[]>('all', false);
  return rows.map((row) => row.locale);
}

/** Builds nested messages from flat entries; the objects are created here, so filling them in place is safe. */
function nest(entries: readonly { path: string[]; value: string }[]): Messages {
  const root: Messages = {};
  for (const { path, value } of entries) {
    let node = root;
    for (const segment of path.slice(0, -1)) {
      const child = node[segment];
      node = typeof child === 'object' ? child : (node[segment] = {});
    }
    const leaf = path.at(-1);
    if (leaf !== undefined) node[leaf] = value;
  }
  return root;
}

/** All the tenant's overrides as `{ [locale]: Messages }`, the file format of export and import. */
export async function exportOverrides(context: TenantContext): Promise<Record<string, Messages>> {
  const rows = await context.em.find(
    MessageOverride,
    {},
    { orderBy: { locale: 'asc', key: 'asc' } },
  );
  const byLocale = Map.groupBy(rows, (row) => row.locale);
  return Object.fromEntries(
    [...byLocale].map(([locale, localeRows]) => [
      locale,
      nest(
        localeRows.map(({ namespace, key, value }) => ({
          path: [namespace, ...key.split('.')],
          value,
        })),
      ),
    ]),
  );
}

/** Validates an untrusted import file and flattens it: locales, depth, size and leaf types are all checked. */
function flattenImportFile(file: unknown): OverrideInput[] {
  const files = z.record(LOCALE, z.record(z.string(), z.unknown())).parse(file);
  const locales = Object.keys(files);
  if (locales.length > OVERRIDE_LIMITS.locales) {
    throw new Error(`An import file can hold at most ${OVERRIDE_LIMITS.locales} languages`);
  }
  const entries: OverrideInput[] = [];
  const walk = (locale: string, node: unknown, path: string[]): void => {
    if (path.length > OVERRIDE_LIMITS.depth) throw new Error('An import file is nested too deeply');
    if (typeof node === 'string') {
      const [namespace = '', ...key] = path;
      entries.push({ locale, namespace, key: key.join('.'), value: node });
      if (entries.length > OVERRIDE_LIMITS.perTenant) {
        throw new Error(`An import file can hold at most ${OVERRIDE_LIMITS.perTenant} texts`);
      }
      return;
    }
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new Error(
        `Import file: "${[locale, ...path].join('.')}" must be text or a group of texts`,
      );
    }
    for (const [key, child] of Object.entries(node)) walk(locale, child, [...path, key]);
  };
  for (const locale of locales) walk(locale, files[locale], []);
  return entries;
}

/**
 * Imports a file made by `exportOverrides()`; existing keys are replaced, others are kept. The whole file is
 * validated before anything is written, and the caller's `withTenant()` transaction makes it all-or-nothing.
 */
export async function importOverrides(context: TenantContext, file: unknown): Promise<void> {
  for (const entry of flattenImportFile(file)) await setOverride(context, entry);
}
