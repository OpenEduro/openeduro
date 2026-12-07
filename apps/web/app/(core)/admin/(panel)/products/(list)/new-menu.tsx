'use client';

import { Button, cn, Link } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { NEW_ITEMS } from '../../../../../../lib/product-list';
import type { ProductLimits } from './product-list';

const focusRing =
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring';

/**
 * "+ Nowy" (D4): a disclosure with what can be created — a course, a file or a bundle. Escape closes it and returns
 * the focus to its button; a click or the focus elsewhere closes it too. At a hosted edition's limit an item is shown,
 * but not as a link.
 */
export function NewMenu({ label, limits }: { label: string; limits: ProductLimits }) {
  const t = useTranslations('web.products.list');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const item = 'flex h-10 items-center rounded-md px-3 text-sm';
  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !rootRef.current?.contains(next)) setOpen(false);
      }}
    >
      <Button
        ref={buttonRef}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        {label}
      </Button>
      {open ? (
        <ul
          id={panelId}
          className="absolute right-0 z-10 mt-2 flex w-56 flex-col gap-0.5 rounded-xl border border-border bg-surface-elevated p-1.5 shadow-lg"
        >
          {NEW_ITEMS.map(({ item: kind, href, limit }) => (
            <li key={kind}>
              {limits[limit] ? (
                <span aria-disabled="true" className={cn(item, 'text-text-secondary')}>
                  {t('atLimit', { item: t(`newItems.${kind}`) })}
                </span>
              ) : (
                <Link
                  href={href}
                  className={cn(item, 'text-text-primary hover:bg-surface-muted', focusRing)}
                >
                  {t(`newItems.${kind}`)}
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
