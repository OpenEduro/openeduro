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
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: (field: FieldProps) => ReactNode;
}) {
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text-primary">
        {label}
      </label>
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

/** Lists a form's errors at the top; each links to its field (focus moves there). */
export function ErrorSummary({
  title,
  errors,
}: {
  title: ReactNode;
  errors: readonly { fieldId: string; message: string }[];
}) {
  if (errors.length === 0) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-danger-foreground bg-danger-background p-4 text-sm text-danger-foreground"
    >
      <p className="font-semibold">{title}</p>
      <ul className="mt-2 list-disc pl-5">
        {errors.map((error) => (
          <li key={error.fieldId}>
            <a
              href={`#${error.fieldId}`}
              className="underline"
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(error.fieldId)?.focus();
              }}
            >
              {error.message}
            </a>
          </li>
        ))}
      </ul>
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
