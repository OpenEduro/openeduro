'use client';

import { RadioGroup } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn';

export interface RadioCardOption {
  value: string;
  title: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface RadioCardsProps extends Omit<ComponentProps<typeof RadioGroup.Root>, 'children'> {
  options: readonly RadioCardOption[];
}

/** A radio group shown as cards; arrow keys move the selection. */
export function RadioCards({ options, className, ...props }: RadioCardsProps) {
  return (
    <RadioGroup.Root className={cn('grid gap-3', className)} {...props}>
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className="flex flex-col items-start gap-1 rounded-lg border border-control-border bg-surface p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-accent"
        >
          <span className="text-sm font-semibold text-text-primary">{option.title}</span>
          {option.description ? (
            <span className="text-sm text-text-secondary">{option.description}</span>
          ) : null}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
