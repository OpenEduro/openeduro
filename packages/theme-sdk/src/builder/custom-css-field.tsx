'use client';

import { Textarea } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { sanitizeCssOfBlock, sanitizeCssOfPage } from '@openeduro/page-document/styles/compile';
import type { CssProblem, SanitizedCss } from '@openeduro/page-document/styles/custom-css';
import { DEVICES, type Device } from '@openeduro/page-document/styles/devices';
import {
  blockPatch,
  clearLivePatch,
  rootPatch,
  setLivePatch,
  type LivePatch,
} from './styles/live-styles';
import { useEditedDevice, usePanelState, usePuck } from './styles/panel-state';
import { useBuilderText } from './editor-fields';

/** How long typing pauses before the preview follows. */
const PREVIEW_DELAY = 200;

function ProblemList({
  id,
  problems,
  scope,
}: {
  id: string;
  problems: CssProblem[];
  scope: 'block' | 'page';
}) {
  const t = useBuilderText();
  // Not a live region: it changes while typing; the count is announced when the field is left.
  return (
    <div id={id} className="flex flex-col gap-1">
      {problems.length > 0 ? (
        <>
          <p className="text-xs font-medium text-danger-foreground">
            {t('customCss.problems', { count: problems.length })}
          </p>
          <ul className="flex list-disc flex-col gap-0.5 pl-4 text-xs text-danger-foreground">
            {problems.map((problem) => (
              <li key={`${problem.line}-${problem.reason}-${problem.subject}`}>
                {t(`customCss.problem.${problem.reason}`, {
                  line: problem.line,
                  subject: problem.subject,
                  scope,
                })}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/**
 * A creator's own CSS, typed in a plain text field (PLAN 1.10 B4, ADR 0026). The preview follows a short pause in
 * typing; the page changes once, when the field is left (or when it goes away with a change in it). What the
 * sanitizer refuses is listed under the field, with its line, and never reaches the page.
 */
function CssEditor({
  label,
  hint,
  value,
  scope,
  sanitize,
  preview,
  onCommit,
}: {
  label: string;
  hint: string;
  value: string;
  scope: 'block' | 'page';
  sanitize: (text: string) => SanitizedCss;
  preview: (text: string) => LivePatch;
  onCommit: (text: string) => void;
}) {
  const t = useBuilderText();
  const { announce } = usePanelState();
  const fieldId = useId();
  const hintId = useId();
  const problemsId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  // The list of problems follows typing without slowing it down.
  const checked = useDeferredValue(text);
  const { problems } = useMemo(() => sanitize(checked), [sanitize, checked]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const previewed = useRef<LivePatch | null>(null);
  // A draft not saved yet, with the save that belongs to it (its block and device).
  const pending = useRef<{ text: string; commit: (text: string) => void } | null>(null);
  const commit = () => {
    clearTimeout(timer.current);
    const draftNow = pending.current;
    pending.current = null;
    if (draftNow && draftNow.text !== value) draftNow.commit(draftNow.text);
    clearLivePatch(previewed.current);
    previewed.current = null;
  };
  const latestCommit = useRef(commit);
  useEffect(() => {
    latestCommit.current = commit;
  });
  // Leaving with a change (another device or block chosen from the keyboard) still saves it.
  useEffect(() => () => latestCommit.current(), []);
  // The value changed elsewhere (undo, another copy of the panel): the field shows it.
  const shown = useRef(value);
  useEffect(() => {
    if (shown.current !== value && pending.current === null) setDraft(null);
    shown.current = value;
  }, [value]);
  return (
    <div data-oe-field className="flex min-w-0 flex-col gap-2">
      <label htmlFor={fieldId} className="text-sm font-medium text-text-primary">
        {label}
      </label>
      <p id={hintId} className="text-xs text-text-secondary">
        {hint}
      </p>
      <Textarea
        id={fieldId}
        value={text}
        rows={8}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        invalid={problems.length > 0}
        aria-describedby={`${hintId} ${problemsId}`}
        className="font-mono text-xs"
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          pending.current = { text: next, commit: onCommit };
          clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            previewed.current = preview(next);
            setLivePatch(previewed.current);
          }, PREVIEW_DELAY);
        }}
        onBlur={() => {
          commit();
          setDraft(null);
          const found = sanitize(text).problems.length;
          if (found > 0) announce(t('customCss.problems', { count: found }));
        }}
      />
      <ProblemList id={problemsId} problems={problems} scope={scope} />
    </div>
  );
}

type DeviceCss = Partial<Record<Device, string>>;

const deviceCssOf = (value: unknown): DeviceCss => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    DEVICES.flatMap((device) => {
      const text: unknown = Object.hasOwn(value, device)
        ? (value as Record<string, unknown>)[device]
        : undefined;
      return typeof text === 'string' ? [[device, text]] : [];
    }),
  );
};

/** The CSS with one device's text changed; an emptied text is removed. */
const withDeviceCss = (css: DeviceCss, device: Device, text: string): DeviceCss => {
  const others = Object.fromEntries(Object.entries(css).filter(([name]) => name !== device));
  return text.trim() === '' ? others : { ...others, [device]: text };
};

/** A block's own CSS for the device the preview shows (Zaawansowane). */
export function BlockCssField({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (css: DeviceCss) => void;
}) {
  const t = useTranslations('web.builder');
  const device = useEditedDevice();
  const id = usePuck((puck) => {
    const selected = puck.selectedItem?.props.id;
    return typeof selected === 'string' ? selected : '';
  });
  const sanitizeBlock = useCallback((text: string) => sanitizeCssOfBlock(id, text), [id]);
  const css = deviceCssOf(value);
  if (!id) return null;
  return (
    <CssEditor
      // Another device or block starts from its own text.
      key={`${id}-${device}`}
      label={t('customCss.block')}
      hint={t('customCss.blockHint', { device: t(`devices.${device}`) })}
      value={css[device] ?? ''}
      scope="block"
      sanitize={sanitizeBlock}
      preview={(text) => blockPatch(id, { css: withDeviceCss(css, device, text) })}
      onCommit={(text) => onChange(withDeviceCss(css, device, text))}
    />
  );
}

/** The page's own CSS (the page's settings). */
export function PageCssField({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (css: string) => void;
}) {
  const t = useBuilderText();
  return (
    <CssEditor
      label={t('customCss.page')}
      hint={t('customCss.pageHint')}
      value={typeof value === 'string' ? value : ''}
      scope="page"
      sanitize={sanitizeCssOfPage}
      preview={(text) => rootPatch({ css: text })}
      onCommit={onChange}
    />
  );
}
