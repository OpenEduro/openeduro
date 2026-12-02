'use client';

import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { Button } from './button';

function activeElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

/**
 * Full-screen editor shell (lessons, quizzes, page builder): a modal dialog over the page, with X, the title and the
 * save actions in the top bar (D-024). X and Escape call `onClose`, so ask there before discarding unsaved changes.
 * Mount it while the editor is open; focus returns to where it was when it unmounts.
 */
export function FullScreenEditor({
  title,
  closeLabel,
  onClose,
  actions,
  children,
}: {
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  // Radix returns focus only to a Dialog.Trigger, and the editor has none: remember where focus was before it opened.
  const [returnFocusTo] = useState(activeElement);
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocusTo?.focus();
          }}
          className="fixed inset-0 z-40 flex flex-col bg-background text-text-primary"
        >
          <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-2">
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={closeLabel}>
                <X aria-hidden="true" />
              </Button>
            </DialogPrimitive.Close>
            <DialogPrimitive.Title className="flex-1 truncate text-base font-semibold">
              {title}
            </DialogPrimitive.Title>
            {actions}
          </div>
          <div className="flex-1 overflow-y-auto">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
