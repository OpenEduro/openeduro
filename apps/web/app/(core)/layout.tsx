import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import './globals.css';
import { parseTheme, THEME_COOKIE, themeClass } from '../../lib/theme';
import { NextLinkProvider } from './next-link-provider';

export const metadata: Metadata = {
  title: { default: 'OpenEduro', template: '%s · OpenEduro' },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = themeClass(parseTheme((await cookies()).get(THEME_COOKIE)?.value));
  return (
    <html
      lang={await getLocale()}
      className={`${GeistSans.variable} ${GeistMono.variable} ${theme}`.trim()}
    >
      <body className="min-h-screen antialiased">
        <NextIntlClientProvider>
          <NextLinkProvider>{children}</NextLinkProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
