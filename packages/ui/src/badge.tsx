import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from './cn';

/** Status badges use the *-foreground text colours, which pass AA on their backgrounds (D-024). */
export const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-xs font-medium',
  {
    variants: {
      variant: {
        neutral: 'bg-neutral-background text-neutral-foreground',
        primary: 'bg-accent text-accent-foreground',
        success: 'bg-success-background text-success-foreground',
        warning: 'bg-warning-background text-warning-foreground',
        danger: 'bg-danger-background text-danger-foreground',
        info: 'bg-info-background text-info-foreground',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

export interface BadgeProps extends ComponentProps<'span'>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
