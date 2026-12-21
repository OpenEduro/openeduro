'use client';

import { useState } from 'react';

/**
 * The last value that was not null. A dialog opened for a row keeps showing that row's name while it closes (its
 * exit animation runs after the row is cleared), instead of an empty title.
 */
export function useLastPresent<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
