import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-surface-muted',
        outline: 'border border-border-strong bg-surface text-text-primary hover:bg-surface-muted',
        ghost: 'text-text-primary hover:bg-surface-muted',
        destructive: 'bg-danger-foreground text-surface',
      },
      size: {
        sm: 'h-8 px-3',
        md: 'h-10 px-4',
        lg: 'h-11 px-6 text-base',
        icon: 'size-10',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Renders the child element (e.g. a link) with button styles instead of a <button>. */
  asChild?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type,
  disabled,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) {
    // A link cannot be :disabled; take it out of the tab order and block activation instead.
    const disabledProps = disabled
      ? {
          'aria-disabled': true,
          tabIndex: -1,
          onClick: (event: { preventDefault(): void }) => event.preventDefault(),
        }
      : {};
    return <Slot.Root className={classes} {...props} {...disabledProps} />;
  }
  return <button type={type ?? 'button'} className={classes} disabled={disabled} {...props} />;
  return <button type={type ?? 'button'} className={classes} {...props} />;
}
