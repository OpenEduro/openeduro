'use client';

import type { FunnelChoices } from '@openeduro/app';
import {
  branchFrom,
  insertStep,
  moveStep,
  newStep,
  removeStep,
  slotOf,
  updateStep,
  type Slot,
  type StepType,
} from '@openeduro/funnels/edit';
import {
  FUNNEL_SCHEMA,
  funnelProblems,
  type FunnelDefinition,
  type FunnelProblem,
  type FunnelStatus,
  type FunnelStep,
} from '@openeduro/funnels/rules';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  RadioCards,
  SnackbarProvider,
  useFocusFirstInvalid,
  useSnackbar,
} from '@openeduro/ui';
import { Redo2, Undo2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { closeChoice, useAutosave, type SaveAnswer } from '../../../../../../lib/builder-autosave';
import { historyOf, record, redo, undo, type History } from '../../../../../../lib/edit-history';
import {
  FUNNELS_PATH,
  freshStepId,
  mergeProblems,
  stillRefused,
  unfinishedCount,
} from '../../../../../../lib/funnel-forms';
import { ENTRY_NODE, stepNode } from '../../../../../../lib/funnel-layout';
import { sameJson } from '../../../../../../lib/page-forms';
import { useSavedText } from '../../../../../../lib/use-saved-text';
import {
  funnelDraftAction,
  publishFunnelAction,
  saveFunnelDraftAction,
  setFunnelPausedAction,
} from '../../../(panel)/funnels/actions';
import { useFailureText } from '../../../(panel)/funnels/funnel-dialogs';
import { STATUS_VARIANTS } from '../../../(panel)/funnels/funnel-list';
import { FunnelCanvas } from './funnel-canvas';
import { EntryForm, StepForm, StepPanel } from './step-panel';
import { useStepText } from './step-text';

export interface FunnelEditorProps {
  funnel: { id: string; name: string; status: FunnelStatus; revision: number; savedAt: string };
  draft: FunnelDefinition;
  choices: FunnelChoices;
}

/** Text fields undo what is typed in them themselves. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.matches('input, textarea, select');

export function FunnelEditor(props: FunnelEditorProps) {
  const t = useTranslations('web.funnels');
  return (
    <SnackbarProvider closeLabel={t('close')}>
      <Editor {...props} />
    </SnackbarProvider>
  );
}

function useFunnelAutosave(funnel: FunnelEditorProps['funnel']) {
  const { id } = funnel;
  const initialSavedAt = useMemo(() => new Date(funnel.savedAt), [funnel.savedAt]);
  const save = useCallback(
    async (revision: number, definition: FunnelDefinition): Promise<SaveAnswer | null> => {
      const result = await saveFunnelDraftAction(id, revision, definition).catch(() => null);
      if (!result) return null;
      if (result.ok) return { ok: true, ...result.value };
      const notice = result.failure.kind === 'notice' ? result.failure.notice : null;
      const reason =
        notice === 'conflict'
          ? 'conflict'
          : notice === 'invalidDefinition'
            ? 'invalidDocument'
            : 'failed';
      return { ok: false, reason };
    },
    [id],
  );
  // A save whose answer was lost arrived when the server holds what it sent.
  const arrived = useCallback(
    async (sent: FunnelDefinition): Promise<number | null> => {
      const server = await funnelDraftAction(id).catch(() => null);
      if (!server?.ok) return null;
      const parsed = FUNNEL_SCHEMA.safeParse(sent);
      return parsed.success && sameJson(parsed.data, server.value.draft)
        ? server.value.revision
        : null;
    },
    [id],
  );
  return useAutosave<FunnelDefinition>({
    initialRevision: funnel.revision,
    initialSavedAt,
    save,
    arrived,
  });
}

/**
 * The canvas editor (mockup Funnel, ADR 0050): the steps as a tree, the settings of the selected one, and in the top
 * bar X, undo, pausing, "Zapisz" and "Opublikuj". Every change is saved by itself; "Zapisz" does it at once.
 */
function Editor({ funnel, draft, choices }: FunnelEditorProps) {
  const t = useTranslations('web.funnels');
  const router = useRouter();
  const snackbar = useSnackbar();
  const failureText = useFailureText();
  const autosave = useFunnelAutosave(funnel);
  const text = useStepText(choices);
  const [history, setHistory] = useState<History<FunnelDefinition>>(() => historyOf(draft));
  const definition = history.present;
  /** Counts undo and redo: the panel's fields then start again from the definition. */
  const [turn, setTurn] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [status, setStatus] = useState(funnel.status);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** After the first "Opublikuj" the canvas shows what is unfinished. */
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState<readonly FunnelProblem[]>([]);
  const [leaving, setLeaving] = useState(false);
  const [said, setSaid] = useState('');
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const { ref: panel, focusFirstInvalid } = useFocusFirstInvalid<HTMLDivElement>();
  const savedText = useSavedText(autosave.savedAt);

  const problems = useMemo(
    () => (checked ? mergeProblems(funnelProblems(definition), refused) : []),
    [checked, definition, refused],
  );
  const unfinished = useMemo(() => new Set(problems.map(({ stepId }) => stepId)), [problems]);
  const steps = useMemo(
    () => new Map(definition.steps.map((step) => [step.id, step])),
    [definition],
  );
  const textOf = useCallback(
    (id: string) => {
      const step = steps.get(id);
      return step ? text.step(step, definition) : { type: '', title: '', detail: null };
    },
    [steps, definition, text],
  );
  const step = selected === null ? undefined : steps.get(selected);

  /** After the render that shows it: a node of the canvas takes the focus. */
  function focusNode(id: string) {
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-funnel-node="${id}"]`)?.focus(),
    );
  }
  const focusPanel = () => requestAnimationFrame(() => panelHeading.current?.focus());

  function show(next: History<FunnelDefinition>) {
    if (next.present === definition) {
      setHistory(next);
      return;
    }
    setHistory(next);
    setRefused((current) => stillRefused(current, definition, next.present));
    setStatus((current) => (current === 'active' ? 'changed' : current));
    autosave.change(next.present);
  }
  const change = (next: FunnelDefinition, key: string | null = null) => {
    // Not a change: e.g. a condition's kind before its item is chosen.
    if (!sameJson(next, definition)) show(record(history, next, key));
  };

  function turnTo(next: History<FunnelDefinition>, message: string) {
    if (next === history) return;
    show(next);
    setTurn((count) => count + 1);
    setMoving(null);
    if (selected !== ENTRY_NODE && !next.present.steps.some(({ id }) => id === selected)) {
      setSelected(null);
    }
    setSaid(message);
  }
  const goBack = () => turnTo(undo(history), t('editor.undone'));
  const goForward = () => turnTo(redo(history), t('editor.redone'));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && moving !== null) {
        setMoving(null);
        focusNode(stepNode(moving));
        return;
      }
      // An open dialog or menu keeps its keys.
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) goBack();
      else if (key === 'y' || key === 'z') goForward();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function select(id: string | null) {
    if (moving !== null) return;
    setSelected(id);
    if (id !== null) focusPanel();
  }

  function add(slot: Slot, type: StepType) {
    const id = freshStepId(definition.steps, () => crypto.randomUUID().slice(0, 8));
    change(insertStep(definition, slot, newStep(type, id)));
    setSelected(id);
    setSaid(t('editor.add.done', { type: t(`editor.types.${type}`) }));
  }

  function move(id: string, slot: Slot) {
    change(moveStep(definition, id, slot));
    setMoving(null);
    setSaid(t('editor.move.done', { step: textOf(id).title }));
    focusNode(stepNode(id));
  }

  function remove(id: string, keep?: 'yes' | 'no') {
    const before = slotOf(definition, id)?.after ?? null;
    const removed = textOf(id).title;
    change(removeStep(definition, id, keep));
    setRemoving(null);
    setSelected(null);
    snackbar.show(t('editor.remove.done', { step: removed }));
    focusNode(before === null ? ENTRY_NODE : stepNode(before));
  }
  function askRemove(target: FunnelStep) {
    const branches = target.type === 'condition' && (target.yes ?? target.no) !== null;
    if (branches) setRemoving(target.id);
    else remove(target.id);
  }

  /** Sends what is not saved yet; true when the server has everything the canvas shows. */
  const sendAll = async () => (await autosave.flush()) && !autosave.refused();
  async function saveNow() {
    if (await sendAll()) setSaid(t('editor.savedNow'));
  }

  function showProblems(found: readonly FunnelProblem[]) {
    setChecked(true);
    setFailure(t('editor.incomplete', { count: unfinishedCount(found) }));
    setSelected(found[0]?.stepId ?? ENTRY_NODE);
    setMoving(null);
    focusFirstInvalid();
  }

  async function publish() {
    if (busy) return;
    setFailure(null);
    const own = funnelProblems(definition);
    if (own.length > 0) {
      showProblems(own);
      return;
    }
    setBusy(true);
    if (!(await sendAll())) {
      setBusy(false);
      setFailure(t(autosave.refused() ? 'editor.save.refused' : 'editor.save.failed'));
      return;
    }
    const result = await publishFunnelAction(funnel.id, autosave.revision()).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      setChecked(false);
      setRefused([]);
      // A change made while it was publishing is not in the published version.
      const newer = autosave.pending() || autosave.revision() > result.value.revision;
      setStatus((current) => (current === 'paused' ? current : newer ? 'changed' : 'active'));
      snackbar.show(t(status === 'paused' ? 'editor.publishedPaused' : 'editor.published'));
      return;
    }
    if (result?.failure.kind === 'incomplete') {
      setRefused(result.failure.problems);
      showProblems(result.failure.problems);
      return;
    }
    setFailure(failureText(result?.failure));
  }

  async function togglePause() {
    if (busy) return;
    const paused = status !== 'paused';
    setBusy(true);
    setFailure(null);
    const result = await setFunnelPausedAction(funnel.id, paused).catch(() => null);
    setBusy(false);
    if (!result?.ok) {
      setFailure(failureText(result?.failure));
      return;
    }
    setStatus(autosave.pending() && !paused ? 'changed' : result.value);
    snackbar.show(t(paused ? 'pause.paused' : 'pause.resumed'));
  }

  function leave() {
    autosave.leave();
    router.push(FUNNELS_PATH);
  }
  function reload() {
    autosave.leave();
    window.location.reload();
  }
  async function close() {
    const saved = await autosave.flush();
    const choice = closeChoice({ saved, pending: autosave.pending(), refused: autosave.refused() });
    if (choice === 'leave') leave();
    else if (choice === 'confirm') setLeaving(true);
    else setSaid(t('editor.closeFailed'));
  }

  const troubled = ['failed', 'refused', 'conflict'].includes(autosave.state);
  const stateText = troubled
    ? t(`editor.save.${autosave.state as 'failed' | 'refused' | 'conflict'}`)
    : autosave.state === 'saved'
      ? savedText
        ? t('editor.save.saved', { when: savedText })
        : t('editor.save.auto')
      : t('editor.save.saving');
  const codesOf = (id: string | null) =>
    problems.filter(({ stepId }) => stepId === id).map(({ code }) => code);

  return (
    <div className="fixed inset-0 flex flex-col bg-background text-text-primary">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-4 py-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('editor.close')}
          onClick={() => void close()}
        >
          <X aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 flex-1 basis-48 flex-col">
          <h1 className="truncate font-semibold">{funnel.name}</h1>
          <p
            className={`truncate text-xs ${troubled ? 'text-danger-foreground' : 'text-text-secondary'}`}
          >
            {stateText}
          </p>
        </div>
        <Badge variant={STATUS_VARIANTS[status]}>{t(`status.${status}`)}</Badge>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('editor.undo')}
            aria-disabled={history.past.length === 0 || undefined}
            onClick={goBack}
          >
            <Undo2 aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('editor.redo')}
            aria-disabled={history.future.length === 0 || undefined}
            onClick={goForward}
          >
            <Redo2 aria-hidden="true" />
          </Button>
          {status === 'draft' ? null : (
            <Button
              variant="outline"
              size="sm"
              aria-disabled={busy || undefined}
              onClick={() => void togglePause()}
            >
              {t(status === 'paused' ? 'pause.resume' : 'pause.pause')}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void saveNow()}>
            {t('editor.saveNow')}
          </Button>
          <Button size="sm" aria-disabled={busy || undefined} onClick={() => void publish()}>
            {t('editor.publish')}
          </Button>
        </div>
      </header>
      {failure ? (
        <Alert tone="error" className="rounded-none px-4">
          {failure}
        </Alert>
      ) : null}
      {moving !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-info-background px-4 py-2 text-sm text-info-foreground">
          <p>{t('editor.move.hint', { step: textOf(moving).title })}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setMoving(null);
              focusNode(stepNode(moving));
            }}
          >
            {t('cancel')}
          </Button>
        </div>
      ) : null}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <FunnelCanvas
          definition={definition}
          selected={selected}
          moving={moving}
          unfinished={unfinished}
          entryText={text.entry(definition)}
          textOf={textOf}
          onSelect={select}
          onAdd={add}
          onAdded={() => panelHeading.current?.focus()}
          onMove={move}
        />
        <div ref={panel} className="contents">
          {moving === null && (step || selected === ENTRY_NODE) ? (
            <StepPanel
              key={`${selected}:${turn}`}
              text={step ? textOf(step.id) : text.entry(definition)}
              heading={panelHeading}
              onClose={() => {
                setSelected(null);
                focusNode(step ? stepNode(step.id) : ENTRY_NODE);
              }}
              {...(step
                ? {
                    onMove: () => {
                      setMoving(step.id);
                      setSaid(t('editor.move.hint', { step: textOf(step.id).title }));
                      focusNode(stepNode(step.id));
                    },
                    onDelete: () => askRemove(step),
                  }
                : {})}
            >
              {step ? (
                <StepForm
                  value={step}
                  problems={codesOf(step.id)}
                  choices={choices}
                  targets={definition.steps.flatMap((each, index) =>
                    each.type === 'goto'
                      ? []
                      : [
                          {
                            id: each.id,
                            label: t('editor.numbered', {
                              number: index + 1,
                              step: textOf(each.id).title,
                            }),
                          },
                        ],
                  )}
                  onChange={(value, key) =>
                    change(updateStep(definition, value), key ? `${step.id}:${key}` : null)
                  }
                />
              ) : (
                <EntryForm
                  value={definition}
                  problems={codesOf(null)}
                  choices={choices}
                  onChange={({ entry, goal }) => change({ ...definition, entry, goal })}
                />
              )}
            </StepPanel>
          ) : null}
        </div>
      </main>
      <p role="status" className="sr-only">
        {said}
      </p>
      <RemoveConditionDialog
        key={removing}
        definition={definition}
        id={removing}
        onClose={() => setRemoving(null)}
        onRemove={remove}
      />
      <Dialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t('editor.leave.title')}
        description={t('editor.leave.description')}
        closeLabel={t('editor.leave.stay')}
        footer={
          <>
            <Button variant="outline" onClick={() => setLeaving(false)}>
              {t('editor.leave.stay')}
            </Button>
            <Button variant="destructive" onClick={leave}>
              {t('editor.leave.leave')}
            </Button>
          </>
        }
      />
      {/* Saving has stopped: every way out of the dialog (its button, X, Escape) loads the funnel again. */}
      <Dialog
        open={autosave.state === 'conflict'}
        onOpenChange={(open) => {
          if (!open) reload();
        }}
        title={t('editor.conflict.title')}
        description={t('editor.conflict.description')}
        closeLabel={t('editor.conflict.reload')}
        footer={<Button onClick={reload}>{t('editor.conflict.reload')}</Button>}
      />
    </div>
  );
}

/** A condition with steps below it: which branch stays is the creator's choice. */
function RemoveConditionDialog({
  definition,
  id,
  onClose,
  onRemove,
}: {
  definition: FunnelDefinition;
  id: string | null;
  onClose: () => void;
  onRemove: (id: string, keep?: 'yes' | 'no') => void;
}) {
  const t = useTranslations('web.funnels');
  const step = definition.steps.find((each) => each.id === id);
  const condition = step?.type === 'condition' ? step : null;
  const [keep, setKeep] = useState<string>(condition?.yes ? 'yes' : 'no');
  if (!condition) return null;
  const count = (branch: 'yes' | 'no') => branchFrom(definition, condition[branch]).length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('editor.remove.title')}
      description={t('editor.remove.description')}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() =>
              onRemove(condition.id, keep === 'yes' || keep === 'no' ? keep : undefined)
            }
          >
            {t('editor.remove.confirm')}
          </Button>
        </>
      }
    >
      <RadioCards
        aria-label={t('editor.remove.title')}
        value={keep}
        onValueChange={setKeep}
        options={[
          { value: 'yes', title: t('editor.remove.keepYes', { count: count('yes') }) },
          { value: 'no', title: t('editor.remove.keepNo', { count: count('no') }) },
          { value: 'none', title: t('editor.remove.keepNone') },
        ]}
      />
    </Dialog>
  );
}
