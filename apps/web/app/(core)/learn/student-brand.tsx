import { cn } from '@openeduro/ui';
import type { CSSProperties, ReactNode } from 'react';
import { brandVariables } from '../../../lib/brand';
import type { StudentPlatform } from '../../../lib/student-platform';
import './student-area.css';

/** A page of the student area in the creator's brand colour. */
export function StudentBrand({ area, children }: { area: StudentPlatform; children: ReactNode }) {
  const brand = brandVariables(area.brandColor);
  return (
    <div
      className={cn('min-h-screen bg-background text-text-primary', brand && 'student-brand')}
      style={brand ? (brand as CSSProperties) : undefined}
    >
      {children}
    </div>
  );
}
