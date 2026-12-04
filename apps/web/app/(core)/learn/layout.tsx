import { cn } from '@openeduro/ui';
import type { Metadata } from 'next';
import type { CSSProperties, ReactNode } from 'react';
import { brandVariables } from '../../../lib/brand';
import { studentPlatform } from '../../../lib/student-platform';
import { PlatformClosed } from './platform-frame';
import './student-area.css';

/**
 * Titles carry the platform's name, never OpenEduro's; the student area is private, so search engines skip it (with
 * the X-Robots-Tag header of next.config.ts, and no sitemap).
 */
export async function generateMetadata(): Promise<Metadata> {
  const { platform } = await studentPlatform();
  return {
    title: { template: `%s · ${platform.name}`, default: platform.name },
    robots: { index: false, follow: false },
  };
}

/**
 * The student area of the platform the address serves (ADR 0028), in the creator's brand colour; closed while the
 * platform waits for its deletion (ADR 0015). Every page checks the platform again itself.
 */
export default async function StudentAreaLayout({ children }: { children: ReactNode }) {
  const area = await studentPlatform();
  const brand = brandVariables(area.brandColor);
  return (
    <div
      className={cn('min-h-screen bg-background text-text-primary', brand && 'student-brand')}
      style={brand ? (brand as CSSProperties) : undefined}
    >
      {area.closed ? <PlatformClosed area={area} /> : children}
    </div>
  );
}
