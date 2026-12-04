'use client';

import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { ReactNode } from 'react';
import { Button } from './button';

export interface DialogProps {
  trigger?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  footer?: ReactNode;
  children?: ReactNode;
  /**
   * Runs when the dialog has closed, before focus returns to the trigger; call `event.preventDefault()` and focus
   * something else when the trigger is gone (e.g. the dialog deleted what it was opened from).
   */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * A modal dialog (Google style): focus is trapped inside, Escape closes it and focus returns to the trigger. Focus
 * starts on the first field; the close button sits top-right but comes last in the tab order.
 */
export function Dialog({
  trigger,
  title,
  description,
  closeLabel,
  open,
  onOpenChange,
  footer,
  children,
  onCloseAutoFocus,
}: DialogProps) {
  return (
    <DialogPrimitive.Root
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      {trigger ? <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger> : null}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 bg-overlay" />
        <DialogPrimitive.Content
          className="fixed top-1/2 left-1/2 flex max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl bg-surface-elevated p-6 text-text-primary shadow-lg focus-visible:outline-2 focus-visible:outline-ring"
          {...(description ? {} : { 'aria-describedby': undefined })}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
        >
          <DialogPrimitive.Title className="pr-10 text-lg font-semibold">
            {title}
          </DialogPrimitive.Title>
          {description ? (
            <DialogPrimitive.Description className="text-sm text-text-secondary">
              {description}
            </DialogPrimitive.Description>
          ) : null}
          {children}
          {footer ? <div className="flex justify-end gap-2">{footer}</div> : null}
          <DialogPrimitive.Close asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={closeLabel}
              className="absolute top-4 right-4"
            >
              <X aria-hidden="true" />
            </Button>
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
