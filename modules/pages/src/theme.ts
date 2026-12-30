import type { TenantContext } from '@openeduro/platform';
import { installedThemes, themeOf } from '@openeduro/theme-sdk/installed';
import { z } from 'zod';
import { PageTheme } from './entity';

/** One of the installed themes (ADR 0040). */
export const PAGE_THEME_SCHEMA = z.object({
  theme: z.string().refine((id) => installedThemes.some((theme) => theme.id === id)),
});
export type PageThemeInput = z.input<typeof PAGE_THEME_SCHEMA>;

/** The id of the platform's theme: always an installed one, Default without a choice. */
export async function getPageTheme({ em }: TenantContext): Promise<string> {
  const row = await em.findOne(PageTheme, {});
  return themeOf(row?.theme).id;
}

/** Changes the theme of every page of the platform, published ones too, at once. */
export async function savePageTheme(context: TenantContext, input: PageThemeInput): Promise<void> {
  const { theme } = PAGE_THEME_SCHEMA.parse(input);
  await context.em.upsert(
    PageTheme,
    { tenantId: context.tenantId, theme },
    { onConflictFields: ['tenantId'], onConflictMergeFields: ['theme'] },
  );
}
