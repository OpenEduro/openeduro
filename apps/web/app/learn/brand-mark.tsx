import { cn } from '@openeduro/ui';

/**
 * The platform's mark in the student area (mockups StudentLogin, StudentHome): its logo, or the first letter of its
 * name on the brand colour. Decorative: the platform's name always sits next to it.
 */
export function BrandMark({
  name,
  logoUrl,
  className,
}: {
  name: string;
  logoUrl: string | null;
  className?: string;
}) {
  if (logoUrl) {
    // A signed link to the storage: a plain image, as Next.js image optimisation would cache it past its expiry.
    return (
      <img src={logoUrl} alt="" className={cn('size-9 rounded-lg object-contain', className)} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground',
        className,
      )}
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? ''}
    </span>
  );
}
