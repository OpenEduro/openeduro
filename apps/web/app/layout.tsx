import { GeistMono } from 'geist/font/mono';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import './globals.css';
import { NextLinkProvider } from './next-link-provider';

export const metadata: Metadata = {
  title: { default: 'OpenEduro', template: '%s · OpenEduro' },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={await getLocale()} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen antialiased">
        <NextIntlClientProvider>
          <NextLinkProvider>{children}</NextLinkProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
