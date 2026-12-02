import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './button';

/** Full-screen editor shell: X closes, the title and the save actions sit in the top bar (D-024). */
export function FullScreenEditor({
  title,
  closeLabel,
  onClose,
  actions,
  children,
}: {
  title: ReactNode;
  closeLabel: string;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="flex items-center gap-3 border-b border-border bg-surface px-4 py-2">
        <Button variant="ghost" size="icon" aria-label={closeLabel} onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
        <h1 className="flex-1 truncate text-base font-semibold text-text-primary">{title}</h1>
        {actions}
      </header>
      <main className="flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
