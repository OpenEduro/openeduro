'use server';

import { cookies } from 'next/headers';
import { requirePlatform } from '../../../../../lib/platform';
import { SHORTCUTS_COOKIE } from '../../../../../lib/shortcuts';
import { parseTheme, THEME_COOKIE } from '../../../../../lib/theme';

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Choices from the account screen kept in cookies for this browser: theme and the "/" shortcut (PLAN 1.7). */
export async function savePreferences(preferences: {
  theme: string;
  shortcuts: boolean;
}): Promise<void> {
  await requirePlatform({ whileDeleting: true });
  const jar = await cookies();
  const options = { path: '/', maxAge: ONE_YEAR_SECONDS, sameSite: 'lax' as const };
  jar.set(THEME_COOKIE, parseTheme(preferences.theme), options);
  jar.set(SHORTCUTS_COOKIE, preferences.shortcuts === false ? 'off' : 'on', options);
}
