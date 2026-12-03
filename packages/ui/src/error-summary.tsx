'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Lists a form's errors at the top; each links to its field (focus moves there). After a failed save, change
 * `focusKey` (e.g. a save-attempt counter) and the summary takes focus, so the errors are read out first.
 */
export function ErrorSummary({
  title,
  errors,
  focusKey,
}: {
  title: ReactNode;
  errors: readonly { fieldId: string; message: string }[];
  focusKey?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusKey) ref.current?.focus();
  }, [focusKey]);
  if (errors.length === 0) return null;
  return (
    <div
      ref={ref}
      role="alert"
      tabIndex={-1}
      className="rounded-md border border-danger-foreground bg-danger-background p-4 text-sm text-danger-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <p className="font-semibold">{title}</p>
      <ul className="mt-2 list-disc pl-5">
        {errors.map((error) => (
          <li key={error.fieldId}>
            <a
              href={`#${error.fieldId}`}
              // A 24 px line keeps each link a large enough target (WCAG 2.2, 2.5.8).
              className="inline-block leading-6 underline"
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
