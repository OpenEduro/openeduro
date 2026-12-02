import type { ComponentProps } from 'react';
import { cn } from './cn';

/** A loading placeholder; hidden from assistive technology (announce loading with text or aria-busy). */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'animate-pulse rounded-md bg-surface-muted motion-reduce:animate-none',
        className,
      )}
      {...props}
    />
  );
}
