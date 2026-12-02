import type { ComponentProps } from 'react';
import { cn } from './cn';

export const fieldClasses =
  'w-full rounded-md border border-control-border bg-input px-3 text-sm text-text-primary placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger-foreground';

export interface InputProps extends ComponentProps<'input'> {
  /** Marks the field invalid; link the error message with aria-describedby. */
  invalid?: boolean;
}

export function Input({ className, invalid, ...props }: InputProps) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={cn(fieldClasses, 'h-10', className)}
      {...props}
    />
  );
}
