// Browser only: the autosave of a builder document, for the lesson content editor (PLAN 2.3c, ADR 0031). It follows
// the pages builder's autosave (PLAN 4, `admin/pages/[pageId]/edit/page-builder.tsx`); the actions it calls are given.
import { useCallback, useEffect, useRef, useState } from 'react';

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed' | 'refused' | 'conflict';

/** Why the server refuses the document as it is: sending it again changes nothing. */
export type SaveRefusal = 'invalidDocument' | 'invalidImage';

/** What a save answered: the document's new revision, or why not. */
export type SaveAnswer =
  | { ok: true; revision: number; savedAt: string }
  | { ok: false; reason: 'conflict' | SaveRefusal | 'failed' };

export interface Autosave<D> {
  state: SaveState;
  /** Why the document is refused, while it is. */
  refusal: SaveRefusal | null;
  /** When the server saved it last; null before its first save. */
  savedAt: Date | null;
  /** The document's revision the server has; the next save sends it. */
  revision: () => number;
  /** A change not saved yet, or a save on its way. */
  pending: () => boolean;
  /** The document as it is cannot be saved: leaving loses only what the server refuses anyway. */
  refused: () => boolean;
  change: (data: D) => void;
  /** Saves at once what is not saved yet, and what changes meanwhile; true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** The editor is left on purpose (loaded again): the browser does not ask first. */
  leave: () => void;
}

export interface AutosaveOptions<D> {
  initialRevision: number;
  initialSavedAt: Date | null;
  /** Sends the document with the revision the editor has; null when the answer never came. Keep it stable. */
  save: (revision: number, data: D) => Promise<SaveAnswer | null>;
  /**
   * The server's revision when it holds `sent` (a save whose answer was lost arrived after all), else null. Keep it
   * stable.
   */
  arrived: (sent: D) => Promise<number | null>;
}

/** The pause after a change before the document is saved. */
export const AUTOSAVE_DELAY_MS = 1500;

/**
 * A change is saved after a short pause, one request at a time, with the revision the server gave last. A refusal
 * because the document changed elsewhere (`conflict`) stops saving until the editor is loaded again; but when the
 * answer to an earlier save was lost, the server's document is compared first, as that save may be the change it
 * reports.
 */
export function useAutosave<D>({
  initialRevision,
  initialSavedAt,
  save: send,
  arrived,
}: AutosaveOptions<D>): Autosave<D> {
  const [state, setState] = useState<SaveState>('saved');
  const [refusal, setRefusalState] = useState<SaveRefusal | null>(null);
  const refusalRef = useRef<SaveRefusal | null>(null);
  const setRefusal = useCallback((value: SaveRefusal | null) => {
    refusalRef.current = value;
    setRefusalState(value);
  }, []);
  const [savedAt, setSavedAt] = useState(initialSavedAt);
  const revision = useRef(initialRevision);
  const latest = useRef<D | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopped = useRef(false);
  const leaving = useRef(false);
  // A save that was sent but whose answer never came: it may or may not have arrived.
  const uncertain = useRef<D | null>(null);

  const sendOnce = useCallback(
    async (data: D): Promise<boolean> => {
      const answer = await send(revision.current, data).catch(() => null);
      if (answer?.ok) {
        revision.current = answer.revision;
        uncertain.current = null;
        setSavedAt(new Date(answer.savedAt));
        return true;
      }
      if (answer?.reason === 'conflict') {
        const lost = uncertain.current;
        uncertain.current = null;
        const server = lost ? await arrived(lost).catch(() => null) : null;
        if (server !== null) {
          revision.current = server;
          return sendOnce(data);
        }
        stopped.current = true;
        setState('conflict');
        return false;
      }
      if (answer?.reason === 'invalidDocument' || answer?.reason === 'invalidImage') {
        // Not kept: the same document would be refused again; the next change is sent as usual.
        setRefusal(answer.reason);
        setState('refused');
        return false;
      }
      if (answer === null) uncertain.current = data;
      // Kept to be sent again with the next change or "Spróbuj ponownie".
      latest.current ??= data;
      setState('failed');
      return false;
    },
    [send, arrived, setRefusal],
  );

  /** Sends the latest change once the save on its way has answered; true when it (or nothing to send) succeeded. */
  const save = useCallback(async (): Promise<boolean> => {
    if (stopped.current) return false;
    if (running.current) {
      await running.current;
      return save();
    }
    const data = latest.current;
    if (!data) return true;
    latest.current = null;
    setState('saving');
    const request = sendOnce(data)
      .then((saved) => {
        if (saved) setState(latest.current ? 'unsaved' : 'saved');
        return saved;
      })
      .finally(() => {
        running.current = null;
      });
    running.current = request;
    return request;
  }, [sendOnce]);

  const change = useCallback(
    (data: D) => {
      if (stopped.current) return;
      latest.current = data;
      setRefusal(null);
      setState((current) => (current === 'saving' ? current : 'unsaved'));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), AUTOSAVE_DELAY_MS);
    },
    [save, setRefusal],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    // A change made while a save is on its way is sent right after it, until nothing is left or a save fails.
    while (await save()) {
      if (latest.current === null) return true;
    }
    return false;
  }, [save]);

  // Leaving with changes not saved yet: the browser asks first.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current && (latest.current || running.current)) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  // Leaving without X sends what is not saved yet, without waiting for the answer: the tab hidden or closed, or the
  // editor gone with a navigation inside the app (Back), which no browser warning covers.
  useEffect(() => {
    const sendNow = () => {
      if (!leaving.current && latest.current) void flush();
    };
    const whenHidden = () => {
      if (document.visibilityState === 'hidden') sendNow();
    };
    window.addEventListener('pagehide', sendNow);
    document.addEventListener('visibilitychange', whenHidden);
    return () => {
      window.removeEventListener('pagehide', sendNow);
      document.removeEventListener('visibilitychange', whenHidden);
      clearTimeout(timer.current);
      sendNow();
    };
  }, [flush]);

  return {
    state,
    savedAt,
    refusal,
    revision: () => revision.current,
    pending: () => latest.current !== null || running.current !== null,
    refused: () => refusalRef.current !== null,
    change,
    flush,
    leave: () => {
      leaving.current = true;
    },
  };
}

/** What the editor's X does once the autosave sent what it could. */
export type CloseChoice = 'leave' | 'confirm' | 'stay';

/**
 * X leaves once everything is saved and nothing waits. While a save failed or a change waits, the editor stays, as
 * leaving would lose it. When the last change was refused, leaving drops it: the creator is asked first.
 */
export function closeChoice({
  saved,
  pending,
  refused,
}: {
  saved: boolean;
  pending: boolean;
  refused: boolean;
}): CloseChoice {
  if (refused) return 'confirm';
  return saved && !pending ? 'leave' : 'stay';
}
