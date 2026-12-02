'use client';

import { Progress as ProgressPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';

/** A progress bar always needs an accessible name. */
export type ProgressProps = ComponentProps<typeof ProgressPrimitive.Root> &
  ({ 'aria-label': string } | { 'aria-labelledby': string });

/** Determinate when `value` is a number (out of `max`, default 100); indeterminate when it is null or undefined. */
export function Progress({ className, value, max = 100, ...props }: ProgressProps) {
  const indeterminate = value === null || value === undefined;
  const percent = indeterminate ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <ProgressPrimitive.Root
      value={value}
      max={max}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-surface-muted', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className={cn(
          'h-full bg-primary transition-transform motion-reduce:transition-none',
          indeterminate && 'w-1/3 animate-pulse motion-reduce:animate-none',
        )}
        style={indeterminate ? undefined : { transform: `translateX(-${100 - percent}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}
