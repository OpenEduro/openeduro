'use client';

import { Suspense, lazy, type ComponentProps } from 'react';
import type { SignUpForm } from './sign-up-form';

const Form = lazy(async () => ({ default: (await import('./sign-up-form')).SignUpForm }));

/**
 * The form in a file of its own (ADR 0044). Next.js sends the client components that a route may use to all of its
 * pages, so without this every page of the builder would load the form.
 */
export function LazySignUpForm(props: ComponentProps<typeof SignUpForm>) {
  return (
    <Suspense fallback={null}>
      <Form {...props} />
    </Suspense>
  );
}
