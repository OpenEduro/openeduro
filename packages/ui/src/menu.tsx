'use client';

import { MoreHorizontal } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

export interface MenuItem {
  /** Tells apart items whose labels may repeat (e.g. saved views of the same name). */
  id?: string;
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  /** `danger` marks an action that removes or ends something (e.g. delete). */
  tone?: 'default' | 'danger';
}

export interface MenuProps {
  /** Accessible name of the trigger, e.g. "Actions: Ebook". */
  label: string;
  items: readonly (MenuItem | 'separator')[];
  /** Replaces the default "⋯" icon button. */
  trigger?: ReactNode;
  align?: 'start' | 'end';
  /** Runs before the focus returns to the trigger; `event.preventDefault()` lets the caller move it elsewhere. */
  onCloseAutoFocus?: (event: Event) => void;
}

/**
 * An actions menu (Radix): arrows move between items, Enter runs one, Escape closes it and focus returns to the
 * trigger. Disabled items stay visible so the creator sees the action exists. Not modal: the page behind is not
 * hidden from screen readers, so nothing focusable sits under `aria-hidden`; a click outside closes it.
 */
export function Menu({ label, items, trigger, align = 'end', onCloseAutoFocus }: MenuProps) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="icon" aria-label={label}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={4}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
          className="z-50 min-w-48 rounded-lg border border-border bg-surface-elevated p-1 text-sm text-text-primary shadow-lg"
        >
          {items.map((item, index) =>
            item === 'separator' ? (
              <DropdownMenu.Separator key={`separator-${index}`} className="my-1 h-px bg-border" />
            ) : (
              <DropdownMenu.Item
                key={item.id ?? `${index}-${item.label}`}
                disabled={item.disabled ?? false}
                onSelect={item.onSelect}
                className={cn(
                  'flex min-h-9 cursor-default items-center gap-2 rounded-md px-3 outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-muted [&_svg]:size-4 [&_svg]:shrink-0',
                  item.tone === 'danger' && 'text-danger-foreground',
                )}
              >
                {item.icon}
                {item.label}
              </DropdownMenu.Item>
            ),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
