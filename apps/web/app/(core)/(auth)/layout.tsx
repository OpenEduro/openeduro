import type { ReactNode } from 'react';

const PRODUCT_NAME = 'OpenEduro';

/** The frame of the auth mockups: the product mark above a centred card and its footer link. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-surface-muted px-4 py-10 text-text-primary">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex size-9 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground"
        >
          {PRODUCT_NAME.charAt(0)}
        </span>
        <span className="text-xl font-medium text-text-secondary">{PRODUCT_NAME}</span>
      </div>
      <main className="flex w-full max-w-110 flex-col items-center gap-4">{children}</main>
    </div>
  );
}
