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

/** A radio group shown as cards, each with a radio circle (mockup Onboarding1/5); arrow keys move the selection. */
export function RadioCards({ options, className, ...props }: RadioCardsProps) {
  return (
    <RadioGroup.Root className={cn('grid gap-3', className)} {...props}>
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className="group flex items-start gap-3 rounded-lg border border-control-border bg-surface p-3 text-left transition-colors duration-150 ease-out enabled:hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:ring-1 data-[state=checked]:ring-primary data-[state=checked]:ring-inset"
        >
          <span
            aria-hidden="true"
            data-radio-circle=""
            className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-control-border bg-surface group-data-[state=checked]:border-primary"
          >
            <RadioGroup.Indicator className="size-2 rounded-full bg-primary" />
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-medium text-pretty text-text-primary">
              {option.title}
            </span>
            {option.description ? (
              <span className="text-sm text-pretty text-text-secondary">{option.description}</span>
            ) : null}
          </span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
