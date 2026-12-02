'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type Ref,
} from 'react';
import { cn } from './cn';
import { fieldClasses } from './input';

export interface TextareaProps extends ComponentProps<'textarea'> {
  invalid?: boolean;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

/**
 * A textarea that shows "used/limit" under the field when `maxLength` is set. The counter is linked with
 * aria-describedby (read on focus) but not live, so typing is not interrupted by announcements.
 */
export function Textarea({
  className,
  invalid,
  maxLength,
  onChange,
  value,
  defaultValue,
  ref,
  'aria-describedby': describedBy,
  ...props
}: TextareaProps) {
  const counterId = useId();
  const element = useRef<HTMLTextAreaElement | null>(null);
  const [length, setLength] = useState(String(value ?? defaultValue ?? '').length);
  const used = value === undefined ? length : String(value).length;

  // A form reset changes the value without a change event: recount afterwards.
  useEffect(() => {
    const form = element.current?.form;
    if (!form) return undefined;
    const recount = () => queueMicrotask(() => setLength(element.current?.value.length ?? 0));
    form.addEventListener('reset', recount);
    return () => form.removeEventListener('reset', recount);
  }, []);

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setLength(event.target.value.length);
    onChange?.(event);
  };
  const describedByIds = [describedBy, maxLength ? counterId : undefined].filter(Boolean).join(' ');

  return (
    <div className="flex flex-col gap-1">
      <textarea
        ref={(node) => {
          element.current = node;
          assignRef(ref, node);
        }}
        aria-invalid={invalid || undefined}
        aria-describedby={describedByIds || undefined}
        maxLength={maxLength}
        value={value}
        defaultValue={defaultValue}
        onChange={handleChange}
        className={cn(fieldClasses, 'min-h-24 py-2', className)}
        {...props}
      />
      {maxLength ? (
        <p id={counterId} className="self-end text-xs text-muted-foreground">
          {used}/{maxLength}
        </p>
      ) : null}
    </div>
  );
}
