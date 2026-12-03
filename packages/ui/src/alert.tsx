import type { ComponentProps } from 'react';
import { cn } from './cn';

const TONES = {
  error: 'bg-danger-background text-danger-foreground',
  success: 'bg-success-background text-success-foreground',
  info: 'bg-info-background text-info-foreground',
} as const;

export interface AlertProps extends ComponentProps<'div'> {
  tone: keyof typeof TONES;
}

/**
 * A message above a form (the auth mockups' boxes). Errors are announced at once (`role="alert"`), other messages
 * politely (`role="status"`).
 */
export function Alert({ tone, className, ...props }: AlertProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('rounded-lg px-3 py-2.5 text-sm', TONES[tone], className)}
      {...props}
    />
  );
}
