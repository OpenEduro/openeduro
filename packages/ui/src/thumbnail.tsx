import type { ReactNode } from 'react';
import { cn } from './cn';

export interface ThumbnailProps {
  /** The cover's URL; without one the placeholder shows. */
  src: string | null;
  /** Usually "" next to a visible title: the cover then only decorates. */
  alt: string;
  /** Shown instead of a missing cover, e.g. the kind's icon; hidden from screen readers. */
  fallback: ReactNode;
  className?: string;
}

/** A small cover image of a list row or card (4:3), or a placeholder of the item's kind. */
export function Thumbnail({ src, alt, fallback, className }: ThumbnailProps) {
  const box = cn(
    'flex aspect-[4/3] w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-muted text-text-secondary',
    className,
  );
  if (!src) {
    return (
      <div className={box} aria-hidden="true">
        {fallback}
      </div>
    );
  }
  return (
    <div className={box}>
      <img src={src} alt={alt} loading="lazy" className="size-full object-cover" />
    </div>
  );
}
