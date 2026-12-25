'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from './button';
import { Dialog } from './dialog';
import { Input } from './input';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  closeLabel: string;
  tone?: 'default' | 'danger';
  /** For actions that cannot be undone: the creator types `text` (e.g. the product's name) before confirming. */
  typeToConfirm?: { text: string; label: string };
  /**
   * The action. When it resolves the dialog closes; when it rejects the dialog stays open, so the caller can show
   * why (e.g. the refusal in `children`).
   */
  onConfirm: () => Promise<void>;
  children?: ReactNode;
  /** As the dialog's: where the focus goes when there is no trigger to return it to. */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Asks before an action that removes or changes a lot: a dialog with Cancel and the action itself. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  closeLabel,
  tone = 'default',
  typeToConfirm,
  onConfirm,
  children,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const fieldId = useId();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const blocked =
    pending || (typeToConfirm !== undefined && typed.trim() !== typeToConfirm.text.trim());

  function change(next: boolean) {
    if (!next) setTyped('');
    onOpenChange(next);
  }

  async function confirm() {
    if (blocked) return;
    setPending(true);
    try {
      await onConfirm();
      change(false);
    } catch {
      // The caller shows the reason; the dialog stays open so the creator can read it.
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={change}
      title={title}
      description={description}
      closeLabel={closeLabel}
      {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
      footer={
        <>
          <Button variant="outline" onClick={() => change(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'destructive' : 'primary'}
            aria-disabled={blocked || undefined}
            className={blocked ? 'pointer-events-auto cursor-not-allowed opacity-50' : undefined}
            onClick={() => void confirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {typeToConfirm ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldId} className="text-sm font-medium">
            {typeToConfirm.label}
          </label>
          <Input
            id={fieldId}
            value={typed}
            autoComplete="off"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void confirm();
            }}
          />
        </div>
      ) : null}
    </Dialog>
  );
}
