'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * Takes the user to the first invalid field after a failed save, like React Hook Form's `shouldFocusError`. Put `ref`
 * on the form and call `focusFirstInvalid()` where the save fails: after the render that shows the errors, the first
 * `aria-invalid` control inside the form (in page order) is scrolled to the middle of the screen, clear of the sticky
 * bars, and focused, so a screen reader reads its label with its error.
 */
export function useFocusFirstInvalid<T extends HTMLElement>(): {
  ref: RefObject<T | null>;
  focusFirstInvalid: () => void;
} {
  const ref = useRef<T>(null);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (request === 0) return;
    const field = ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!field) return;
    field.scrollIntoView({ block: 'center' });
    field.focus({ preventScroll: true });
  }, [request]);
  const focusFirstInvalid = useCallback(() => setRequest((count) => count + 1), []);
  return { ref, focusFirstInvalid };
}
