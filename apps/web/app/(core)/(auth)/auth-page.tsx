import { cn, Link } from '@openeduro/ui';
import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';

// Shared by the server pages and the client forms of the auth screens, so no 'use client' here: a constant
// exported from a client module would reach server components as a client reference, not as its value.

/** Links inside text are underlined, so they never rely on colour alone (WCAG 1.4.1). */
export const TEXT_LINK =
  'rounded-sm font-medium text-primary underline underline-offset-4 hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** A query parameter given once; repeated or missing parameters count as missing. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The card of the auth mockups: title, optional subtitle, then the form. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col gap-5 rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div>
        <h1 className="text-2xl font-semibold">{title}</h1>
        {subtitle ? <p className="mt-1 text-text-secondary">{subtitle}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** "Wróć do logowania": the creator's login page, or the student area's (`/learn/login`). */
export function BackToLogin({ label, href = '/login' }: { label: string; href?: string }) {
  return (
    <Link href={href} className={cn(TEXT_LINK, 'inline-flex items-center gap-1.5 text-sm')}>
      <ArrowLeft className="size-4" aria-hidden="true" />
      {label}
    </Link>
  );
}
