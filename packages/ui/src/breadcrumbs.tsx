import { ArrowLeft, ChevronRight } from 'lucide-react';

export interface Crumb {
  label: string;
  /** Omitted for the current page. */
  href?: string;
}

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
        <a
          href={parent.href}
          aria-label={backLabel}
          className="rounded-md p-1 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </a>
      ) : null}
      <ol className="flex flex-wrap items-center gap-1">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex items-center gap-1">
            {index > 0 ? <ChevronRight className="size-4" aria-hidden="true" /> : null}
            {item.href ? (
              <a href={item.href} className="hover:text-text-primary hover:underline">
                {item.label}
              </a>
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
