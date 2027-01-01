import type { StorefrontKind } from '@openeduro/app';
import { cn } from '@openeduro/ui';
import { BookOpen, CalendarClock, FileText, Package } from 'lucide-react';

const ICONS = {
  course: BookOpen,
  file: FileText,
  bundle: Package,
  meetings: CalendarClock,
} as const;

/** An item's cover, or its kind's icon on the brand's tint; decoration next to the item's title. */
export function Cover({
  src,
  kind,
  className,
}: {
  src: string | null;
  kind: StorefrontKind;
  className?: string;
}) {
  const Icon = ICONS[kind];
  return (
    <div
      className={cn(
        'flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-accent text-accent-foreground',
        className,
      )}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Icon aria-hidden="true" className="size-10" />
      )}
    </div>
  );
}
