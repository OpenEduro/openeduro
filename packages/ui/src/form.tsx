import type { ReactNode } from 'react';
import { Button } from './button';

export interface FieldProps {
  id: string;
  invalid: boolean;
  'aria-describedby'?: string;
}

/** A label, a control and its error, linked for assistive technology (WCAG 3.3.1). */
export function FormField({
  id,
  label,
  aside,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  /** Shown at the end of the label row, outside the label (e.g. a character counter). */
  aside?: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: (field: FieldProps) => ReactNode;
}) {
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-text-primary">
          {label}
        </label>
        {aside ? <span className="text-xs text-text-secondary">{aside}</span> : null}
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-text-secondary">
          {hint}
        </p>
      ) : null}
      {children({
        id,
        invalid: Boolean(error),
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      })}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-danger-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The form's save bar, stuck to the bottom of the screen (D-024). */
export function SaveBar({
  saveLabel,
  onSave,
  disabled,
  extra,
}: {
  saveLabel: string;
  onSave?: () => void;
  disabled?: boolean;
  extra?: ReactNode;
}) {
  return (
    <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-border bg-surface px-6 py-3">
      {extra}
      <Button type={onSave ? 'button' : 'submit'} onClick={onSave} disabled={disabled}>
        {saveLabel}
      </Button>
    </div>
  );
}
