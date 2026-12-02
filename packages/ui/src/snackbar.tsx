'use client';

import { X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button } from './button';

interface SnackbarApi {
  show(message: string): void;
}

interface Message {
  id: number;
  text: string;
}

const SnackbarContext = createContext<SnackbarApi | null>(null);
const DURATION_MS = 5000;

function SnackbarMessage({
  message,
  closeLabel,
  onDismiss,
}: {
  message: Message;
  closeLabel: string;
  onDismiss: (id: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovered || focused;
  // The clock stops while the user is on the message and restarts in full after (WCAG 2.2.1).
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => onDismiss(message.id), DURATION_MS);
    return () => clearTimeout(timer);
  }, [paused, message.id, onDismiss]);
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
      className="flex items-center gap-3 rounded-md bg-text-primary px-4 py-3 text-sm text-surface shadow-lg"
    >
      <span className="flex-1">{message.text}</span>
      <Button
        variant="ghost"
        size="icon"
        aria-label={closeLabel}
        className="text-surface hover:bg-transparent"
        onClick={() => onDismiss(message.id)}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * Provides `useSnackbar()`. Messages appear bottom-left after a dialog closes (D-024), are announced politely by a
 * status region, and disappear after 5 seconds (not while the pointer or focus is on them) or when closed. All texts
 * come from the caller (i18n).
 */
export function SnackbarProvider({
  closeLabel,
  children,
}: {
  closeLabel: string;
  children: ReactNode;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const lastId = useRef(0);
  const show = useCallback((text: string) => {
    lastId.current += 1;
    const id = lastId.current;
    setMessages((current) => [...current, { id, text }]);
  }, []);
  const dismiss = useCallback(
    (id: number) => setMessages((current) => current.filter((m) => m.id !== id)),
    [],
  );
  const api = useMemo(() => ({ show }), [show]);
  return (
    <SnackbarContext.Provider value={api}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 left-4 z-50 flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        {messages.map((message) => (
          <SnackbarMessage
            key={message.id}
            message={message}
            closeLabel={closeLabel}
            onDismiss={dismiss}
          />
        ))}
      </div>
    </SnackbarContext.Provider>
  );
}

export function useSnackbar(): SnackbarApi {
  const api = useContext(SnackbarContext);
  if (!api) throw new Error('useSnackbar() needs a <SnackbarProvider> above it');
  return api;
}
