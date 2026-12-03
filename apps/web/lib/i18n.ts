import { tenantIdOf } from '@openeduro/auth';
import { withTenant } from '@openeduro/db';
import {
  listOverrideLocales,
  listOverrides,
  messagesFor,
  resolveLocale,
  type MessageOverrideValue,
  type Messages,
} from '@openeduro/i18n';
import en from '../messages/en.json' with { type: 'json' };
import pl from '../messages/pl.json' with { type: 'json' };
import { getAuth } from './auth';
import { getOrm, registry } from './db';

/** Languages the code ships; tenants may add more through overrides (ADR 0011). */
export const SHIPPED_LOCALES = ['pl', 'en'] as const;
type ShippedLocale = (typeof SHIPPED_LOCALES)[number];
export const DEFAULT_LOCALE: ShippedLocale = 'pl';

const WEB_MESSAGES: Record<ShippedLocale, Messages> = { pl, en };

function isShipped(locale: string): locale is ShippedLocale {
  return (SHIPPED_LOCALES as readonly string[]).includes(locale);
}

/** Shipped messages for a language: each module's under its id, the app's own under "web". */
function shippedMessages(locale: string): Messages {
  const shipped = isShipped(locale) ? locale : DEFAULT_LOCALE;
  return { ...registry.messages(shipped), web: isShipped(locale) ? WEB_MESSAGES[locale] : {} };
}

interface TenantTexts {
  locale: string;
  overrides: MessageOverrideValue[];
}

/** Picks the language and loads the tenant's overrides for it in one tenant transaction. */
async function tenantTexts(
  tenantId: string,
  pick: (available: string[]) => string,
): Promise<TenantTexts> {
  return withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const locale = pick([...SHIPPED_LOCALES, ...(await listOverrideLocales(context))]);
    return { locale, overrides: await listOverrides(context, locale) };
  });
}

/**
 * Locale and messages for one request: the signed-in user's chosen language (account screen, PLAN 1.7), then the
 * NEXT_LOCALE cookie, then Accept-Language, then Polish; shipped messages with
 * the default language as fallback, and the signed-in tenant's overrides on top (ADR 0011). Overrides are cosmetic:
 * if they cannot be loaded, the page still renders with the shipped texts.
 */
export async function requestMessages({
  requestHeaders,
  cookieLocale,
}: {
  requestHeaders: Headers;
  cookieLocale: string | undefined;
}): Promise<{ locale: string; messages: Messages }> {
  let session: Awaited<ReturnType<ReturnType<typeof getAuth>['api']['getSession']>> = null;
  try {
    session = await getAuth().api.getSession({ headers: requestHeaders });
  } catch (error) {
    console.error(
      'Loading the session for the language failed:',
      error instanceof Error ? error.message : String(error),
    );
  }
  const userLocale = typeof session?.user.locale === 'string' ? session.user.locale : undefined;
  const pick = (available: string[]) =>
    resolveLocale({
      cookie: userLocale ?? cookieLocale,
      acceptLanguage: requestHeaders.get('accept-language') ?? undefined,
      available,
      fallback: DEFAULT_LOCALE,
    });
  let texts: TenantTexts = { locale: pick([...SHIPPED_LOCALES]), overrides: [] };
  try {
    const tenantId = tenantIdOf(session);
    if (tenantId) texts = await tenantTexts(tenantId, pick);
  } catch (error) {
    console.error(
      'Loading tenant texts failed:',
      error instanceof Error ? error.message : String(error),
    );
  }
  return {
    locale: texts.locale,
    messages: messagesFor({
      defaults: shippedMessages(DEFAULT_LOCALE),
      requested: shippedMessages(texts.locale),
      overrides: texts.overrides,
    }),
  };
}
