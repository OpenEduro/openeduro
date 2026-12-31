import { Plus } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from './cn';
import { Link } from './link';

export interface NavItem {
  label: string;
  href: string;
  /** Other sections whose pages belong to this item (e.g. the course screens under "Produkty"). */
  also?: readonly string[];
}

export interface NavGroup {
  label: string;
  items: readonly NavItem[];
}

export interface SidebarNavProps {
  /** Accessible name of the menu landmark. */
  label: string;
  /** The current URL path; it decides which item is marked current. */
  currentPath: string;
  /** The "create" action above the menu. */
  create?: NavItem;
  /** Items above the groups (the dashboard). */
  top?: readonly NavItem[];
  groups: readonly NavGroup[];
  /** Items under a separator at the bottom (settings). */
  bottom?: readonly NavItem[];
  /** Extension slot under the menu, for builds based on this app; empty here. Its frame hides when it renders nothing. */
  usage?: ReactNode;
}

const focusRing =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';

function isWithin(path: string, href: string): boolean {
  return path === href || path.startsWith(`${href}/`);
}

/**
 * The item whose page is the current path or contains it. An item that is the root of other items (the dashboard at
 * /admin) only matches exactly, so pages without a menu item (/admin/account) mark nothing.
 */
function activeHref(items: readonly NavItem[], path: string): string | undefined {
  const isRoot = (item: NavItem) => items.some((other) => other.href.startsWith(`${item.href}/`));
  return items.find((item) =>
    isRoot(item)
      ? path === item.href
      : [item.href, ...(item.also ?? [])].some((href) => isWithin(path, href)),
  )?.href;
}

function NavList({
  items,
  current,
  currentPath,
  labelledBy,
}: {
  items: readonly NavItem[];
  current: string | undefined;
  currentPath: string;
  labelledBy?: string;
}) {
  return (
    <ul aria-labelledby={labelledBy} className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = item.href === current;
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? (item.href === currentPath ? 'page' : 'true') : undefined}
              className={cn(
                'flex h-9 items-center rounded-r-full pr-4 pl-6 text-sm',
                active
                  ? 'bg-accent font-semibold text-accent-foreground'
                  : 'text-text-secondary hover:bg-surface-muted hover:text-text-primary',
                focusRing,
              )}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The creator panel's grouped menu (mockup `Main`, D-024): create action, dashboard, groups, settings at the bottom. */
export function SidebarNav({
  label,
  currentPath,
  create,
  top = [],
  groups,
  bottom = [],
  usage,
}: SidebarNavProps) {
  const current = activeHref(
    [...top, ...groups.flatMap((group) => group.items), ...bottom],
    currentPath,
  );
  // The menu is rendered twice (sidebar and drawer), so group label ids must be unique per instance.
  const idPrefix = useId();
  const groupId = (index: number) => `${idPrefix}-group-${index}`;
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5 py-4 pr-3">
      {create ? (
        <Link
          href={create.href}
          className={cn(
            'mb-3 ml-3 inline-flex h-12 items-center gap-2.5 self-start rounded-2xl bg-surface pr-5 pl-4 font-medium text-text-primary shadow-md hover:bg-surface-muted',
            focusRing,
          )}
        >
          <Plus className="size-5" aria-hidden="true" />
          {create.label}
        </Link>
      ) : null}
      <NavList items={top} current={current} currentPath={currentPath} />
      {groups.map((group, index) => (
        <div key={group.label}>
          <p
            id={groupId(index)}
            className="px-6 pt-3.5 pb-1 text-xs font-medium text-text-secondary"
          >
            {group.label}
          </p>
          <NavList
            items={group.items}
            current={current}
            currentPath={currentPath}
            labelledBy={groupId(index)}
          />
        </div>
      ))}
      {bottom.length > 0 ? (
        <div className="mt-3 border-t border-border pt-2">
          <NavList items={bottom} current={current} currentPath={currentPath} />
        </div>
      ) : null}
      {usage ? (
        <div className="mt-4 ml-6 border-t border-border pt-4 empty:hidden">{usage}</div>
      ) : null}
    </nav>
  );
}
