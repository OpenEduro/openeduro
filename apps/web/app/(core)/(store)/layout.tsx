import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { studentPlatform } from '../../../lib/student-platform';
import { StoreFrame } from './store-frame';

/** Titles carry the platform's name, never OpenEduro's. */
export async function generateMetadata(): Promise<Metadata> {
  const { platform, closed } = await studentPlatform();
  return {
    title: { template: `%s · ${platform.name}`, absolute: platform.name },
    ...(closed ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function StoreLayout({ children }: { children: ReactNode }) {
  return <StoreFrame area={await studentPlatform()}>{children}</StoreFrame>;
}
