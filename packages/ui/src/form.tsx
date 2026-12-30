import type { ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

export interface FieldProps {
  id: string;
  invalid: boolean;
  'aria-describedby'?: string;
}

/**
 * A label, a control, its hint and its error, linked for assistive technology (WCAG 3.3.1). The hint sits under the
 * control, as in the mockups, so controls in one row line up whether or not they have a hint.
 */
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
  /** A character counter at the end of the label row, outside the label; shown in tabular figures. */
  aside?: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: (field: FieldProps) => ReactNode;
}) {
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-text-primary">
          {label}
        </label>
        {aside ? (
          <span className="font-mono text-xs text-text-secondary tabular-nums">{aside}</span>
        ) : null}
      </div>
      {children({
        id,
        invalid: Boolean(error),
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
      })}
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-text-secondary">
          {hint}
        </p>
      ) : null}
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
  className,
}: {
  saveLabel: string;
  onSave?: () => void;
  disabled?: boolean;
  extra?: ReactNode;
  /** E.g. an offset above something else stuck to the bottom. */
  className?: string;
}) {
  return (
    <div
      className={cn(
        'sticky bottom-0 flex items-center justify-end gap-3 border-t border-border bg-surface px-6 py-3',
        className,
      )}
    >
      {extra}
      <Button type={onSave ? 'button' : 'submit'} onClick={onSave} disabled={disabled}>
        {saveLabel}
      </Button>
    </div>
  );
}
