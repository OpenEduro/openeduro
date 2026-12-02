import { ArrowLeft, ChevronRight } from 'lucide-react';
import { Link } from './link';

export interface Crumb {
  label: string;
  /** Omitted for the current page. */
  href?: string;
}

const focusRing = 'focus-visible:outline-2 focus-visible:outline-ring';

/** Breadcrumbs above a detail page's title, with a back arrow to the parent (D-024). */
export function Breadcrumbs({
  label,
  backLabel,
  items,
}: {
  label: string;
  backLabel: string;
  items: readonly Crumb[];
}) {
  const parent = [...items].reverse().find((item) => item.href);
  return (
    <nav aria-label={label} className="flex items-center gap-2 text-sm text-text-secondary">
      {parent?.href ? (
        <Link
          href={parent.href}
          aria-label={backLabel}
          className={`rounded-md p-1 hover:bg-surface-muted ${focusRing}`}
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Link>
      ) : null}
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex items-center gap-1">
            {index > 0 ? <ChevronRight className="size-4" aria-hidden="true" /> : null}
            {item.href ? (
              <Link
                href={item.href}
                className={`rounded-sm hover:text-text-primary hover:underline ${focusRing}`}
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="font-medium text-text-primary">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
