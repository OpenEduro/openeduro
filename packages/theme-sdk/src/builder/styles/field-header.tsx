'use client';

import { cn } from '@openeduro/ui';
import { RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Device, State } from '@openeduro/page-document/styles/devices';

/** Where a value comes from, as a field shows it. */
export interface Status {
  own: boolean;
  /** A default (nothing set here or inherited): said to screen readers, not shown. */
  quiet: boolean;
  text: string;
}

/** The status of a property on the edited device and state: its own value, inherited, the block's base or none. */
export function useStatus(): (
  resolved: { device: Device; state: State } | undefined,
  device: Device,
  state: State,
  hasBase: boolean,
) => Status {
  const t = useTranslations('web.builder');
  return (resolved, device, state, hasBase) => {
    if (!resolved) return { own: false, quiet: true, text: hasBase ? t('baseValue') : t('notSet') };
    if (resolved.device === device && resolved.state === state) {
      return { own: true, quiet: false, text: t('ownValue') };
    }
    const where =
      resolved.state === state
        ? t(`devices.${resolved.device}`)
        : `${t(`devices.${resolved.device}`)} · ${t(`states.${resolved.state}`)}`;
    return { own: false, quiet: false, text: t('inherited', { device: where }) };
  };
}

/** A value's status: an own value stands out, an inherited or default one stays quiet. */
export function StatusNote({ id, status }: { id: string; status: Status }) {
  return (
    <span
      id={id}
      className={cn(
        'shrink-0 text-xs',
        status.quiet && 'sr-only',
        status.own
          ? 'rounded-full bg-accent px-2 py-0.5 font-medium text-accent-foreground'
          : 'text-text-secondary',
      )}
    >
      {status.text}
    </span>
  );
}

/**
 * "Restore" as an icon: it takes the property's own value away so it is inherited again. It stays in place while
 * there is nothing to restore, so the keyboard focus is not lost.
 */
export function RestoreButton({
  label,
  own,
  onRestore,
}: {
  label: string;
  own: boolean;
  onRestore: () => void;
}) {
  const t = useTranslations('web.builder');
  return (
    <button
      type="button"
      aria-label={`${t('restore')}: ${label}`}
      title={t('restore')}
      aria-disabled={!own}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-surface-muted hover:text-text-primary focus-visible:outline-2 focus-visible:outline-ring aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
      onClick={() => {
        if (own) onRestore();
      }}
    >
      <RotateCcw aria-hidden="true" size={14} />
    </button>
  );
}

/** A field's first line: its name, where its value comes from, and "Restore". */
export function FieldHeader({
  labelId,
  label,
  noteId,
  status,
  onRestore,
}: {
  labelId: string;
  label: string;
  noteId: string;
  status: Status;
  onRestore: () => void;
}) {
  return (
    <div className="flex min-h-7 items-center gap-2">
      <span id={labelId} className="min-w-0 flex-1 text-sm font-medium text-text-primary">
        {label}
      </span>
      <StatusNote id={noteId} status={status} />
      <RestoreButton label={label} own={status.own} onRestore={onRestore} />
    </div>
  );
}
