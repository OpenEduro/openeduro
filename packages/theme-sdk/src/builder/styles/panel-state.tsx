'use client';

import { createUsePuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  STATES,
  deviceForWidth,
  type Device,
  type State,
} from '@openeduro/page-document/styles/devices';
import type { Styles } from '@openeduro/page-document/styles/model';
import type { StyleGroup } from '@openeduro/page-document/styles/properties';

export const usePuck = createUsePuck();

/** The device of the editor's current preview width (mockup `Builder`: "Edytujesz: Tablet"). */
export function useEditedDevice(): Device {
  return deviceForWidth(usePuck((state) => state.appState.ui.viewports.current.width));
}

export type PanelTab = 'content' | 'style' | 'advanced';

/** Styles copied from a block, with the block's name for the announcement. */
export interface CopiedStyles {
  styles: Styles;
  block: string;
}

interface PanelState {
  /** The state (normal, hover, focus, active) every style field edits. */
  state: State;
  setState: (state: State) => void;
  /** The tab of the panel, kept while another block is selected. */
  tab: PanelTab;
  setTab: (tab: PanelTab) => void;
  /** The style groups shown open, kept while another block is selected. */
  openGroups: ReadonlySet<StyleGroup>;
  toggleGroup: (group: StyleGroup) => void;
  clipboard: CopiedStyles | null;
  setClipboard: (copied: CopiedStyles) => void;
  /** The class whose styles the "Styl" tab edits, or none for the element's own (B4). */
  styleTarget: string | null;
  setStyleTarget: (classId: string | null) => void;
  /** Says a result that has no place of its own on screen (a block inserted or moved, styles pasted). */
  announce: (message: string) => void;
}

const PanelStateContext = createContext<PanelState | null>(null);

/** The editor's panel state, one for the whole editor, with a polite live region for its announcements. */
export function PanelStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>('normal');
  const [tab, setTab] = useState<PanelTab>('content');
  const [openGroups, setOpenGroups] = useState<ReadonlySet<StyleGroup>>(new Set(['spacing']));
  const [clipboard, setClipboard] = useState<CopiedStyles | null>(null);
  const [styleTarget, setStyleTarget] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const toggleGroup = useCallback((group: StyleGroup) => {
    setOpenGroups((open) => {
      const next = new Set(open);
      if (!next.delete(group)) next.add(group);
      return next;
    });
  }, []);
  // The same message twice is announced twice: the text is cleared in between.
  const announce = useCallback((message: string) => {
    setAnnouncement('');
    requestAnimationFrame(() => setAnnouncement(message));
  }, []);
  const value = useMemo(
    () => ({
      state,
      setState,
      tab,
      setTab,
      openGroups,
      toggleGroup,
      clipboard,
      setClipboard,
      styleTarget,
      setStyleTarget,
      announce,
    }),
    [state, tab, openGroups, toggleGroup, clipboard, styleTarget, announce],
  );
  return (
    <PanelStateContext.Provider value={value}>
      {children}
      <p role="status" aria-live="polite" className="sr-only" data-oe-announcer="">
        {announcement}
      </p>
    </PanelStateContext.Provider>
  );
}

export function usePanelState(): PanelState {
  const context = useContext(PanelStateContext);
  if (!context) throw new Error('usePanelState is used outside PanelStateProvider');
  return context;
}

/** Only an interactive block can be focused or pressed; the others offer the normal look and hover. */
const INTERACTIVE_BLOCKS = new Set(['Button']);
const PASSIVE_STATES: readonly State[] = ['normal', 'hover'];

/** The states the selected block offers, and the one being edited among them. */
export function useEditedState(): {
  state: State;
  states: readonly State[];
  setState: (s: State) => void;
} {
  const { state, setState } = usePanelState();
  const type = usePuck((puck) => puck.selectedItem?.type);
  const states = type !== undefined && INTERACTIVE_BLOCKS.has(type) ? STATES : PASSIVE_STATES;
  return { state: states.includes(state) ? state : 'normal', states, setState };
}

/** Above the style groups: the device being edited (from the preview) and the state, chosen with native radios. */
export function StateSwitcher() {
  const t = useTranslations('web.builder');
  const device = useEditedDevice();
  const { state, states, setState } = useEditedState();
  const name = useId();
  const labelId = useId();
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      data-oe-field
      className="mb-4 flex min-w-0 flex-col gap-2"
    >
      <div className="flex items-baseline justify-between gap-2">
        <span id={labelId} className="text-sm font-medium text-text-primary">
          {t('stateLabel')}
        </span>
        <p className="text-xs text-text-secondary">
          {t('editing', { device: t(`devices.${device}`) })}
          {state === 'normal' ? null : ` · ${t(`states.${state}`)}`}
        </p>
      </div>
      {/* Native radios, drawn as a segmented control: the arrow keys move between them. */}
      <div className="flex rounded-md border border-border bg-surface-muted p-0.5">
        {states.map((option) => (
          <label
            key={option}
            className="relative flex min-h-8 flex-1 cursor-pointer items-center justify-center rounded-sm px-2 text-xs font-medium text-text-secondary has-checked:bg-surface has-checked:text-text-primary has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            {/* The radio covers its label, unseen: the whole segment takes the click. */}
            <input
              type="radio"
              name={name}
              className="absolute inset-0 m-0 cursor-pointer opacity-0"
              checked={state === option}
              onChange={() => setState(option)}
            />
            {t(`states.${option}`)}
          </label>
        ))}
      </div>
    </div>
  );
}
