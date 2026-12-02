import type { ComponentProps } from 'react';
import { cn } from './cn';
import { fieldClasses } from './input';

export interface SelectProps extends ComponentProps<'select'> {
  invalid?: boolean;
}

/** A styled native select: full keyboard and screen reader support, and the native picker on phones. */
export function Select({ className, invalid, ...props }: SelectProps) {
  return (
    <select
      aria-invalid={invalid || undefined}
      className={cn(fieldClasses, 'h-10 pr-8', className)}
      {...props}
    />
  );
}
