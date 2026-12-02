import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { requestMessages } from '../lib/i18n';

export default getRequestConfig(async () => {
  const { locale, messages } = await requestMessages({
    requestHeaders: await headers(),
    cookieLocale: (await cookies()).get('NEXT_LOCALE')?.value,
  });
  // Times are shown in the user's time zone once accounts store it; until then the platform default.
  return { locale, messages, timeZone: process.env.DEFAULT_TIME_ZONE ?? 'Europe/Warsaw' };
});
