'use client';

import {
  ANSWER_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  acceptedFormats,
  fileRefusal,
  type FileKind,
  type FileRefusal,
} from '@openeduro/assignments/rules';
import {
  Alert,
  Badge,
  Button,
  cn,
  ConfirmDialog,
  FormField,
  Link,
  Textarea,
  useFocusFirstInvalid,
} from '@openeduro/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type Ref } from 'react';
import {
  isOutdated,
  workErrors,
  workResult,
  type RecordingKind,
  type SentWorkView,
  type StudentAssignmentView,
  type WorkDraft,
  type WorkRefusal,
  type WorkResult,
} from '../../../../../../../lib/assignment-forms';
import { typeList } from '../../../../../../../lib/media-forms';
import { UploadFailed, uploadInParts } from '../../../../../../../lib/upload';
import {
  DropZone,
  linkButton,
  RefusalRow,
  UploadProgress,
  UploadStatus,
  useBytes,
  useFocusRescue,
  useLeaveWarning,
  useTransfer,
  type TransferHandle,
} from '../../../../../admin/media-ui';
import {
  useAssignmentErrorText,
  WorkContent,
  WorkFileBox,
  WorkText,
} from '../../../../../work-parts';
import {
  completeWorkFileAction,
  removeWorkFileAction,
  signWorkFilePartAction,
  startWorkFileAction,
  submitWorkAction,
  type WorkResult as ActionResult,
} from './assignment-actions';
import { Recorder } from './recorder';

const MEGABYTE = 1024 * 1024;

interface Place {
  courseId: string;
  lessonId: string;
}
type Settings = NonNullable<StudentAssignmentView['settings']>;

/** A refusal of the module while the parts are on their way. */
class Refused extends Error {
  readonly refusal: WorkRefusal;

  constructor(refusal: WorkRefusal) {
    super(refusal);
    this.name = 'Refused';
    this.refusal = refusal;
  }
}

/** Sends the file straight to storage in signed parts (ADR 0025); one that fails or is cancelled is removed again. */
async function sendWorkFile(
  place: Place,
  file: File,
  kind: FileKind,
  { onProgress, signal }: TransferHandle,
): Promise<ActionResult> {
  const started = await startWorkFileAction(place, {
    name: file.name,
    size: file.size,
    kind,
  }).catch(() => null);
  if (!started?.ok) return started ?? { ok: false, refusal: 'upload-failed' };
  const own = { lessonId: place.lessonId, fileId: started.value };
  try {
    const parts = await uploadInParts({
      file,
      stored: [],
      signPart: async (part) => {
        const signed = await signWorkFilePartAction(own, part);
        if (!signed.ok) throw new Refused(signed.refusal);
        return signed.value;
      },
      onProgress,
      signal,
    });
    if (signal.aborted) throw new UploadFailed(true);
    return await completeWorkFileAction(own, parts);
  } catch (error) {
    await removeWorkFileAction(own).catch(() => undefined);
    if (signal.aborted) return { ok: false, refusal: 'cancelled' };
    return { ok: false, refusal: error instanceof Refused ? error.refusal : 'upload-failed' };
  }
}

/**
 * Mockup `StudentAssignment` (ADR 0056): what became of the last work, the instructions with their rules, the form
 * that hands new work in, and the work before. The server keeps the file on its way and everything that was sent.
 */
export function StudentAssignmentScreen({
  assignment,
  courseId,
  lessonId,
  programHref,
  preview,
  timeZone,
}: {
  assignment: StudentAssignmentView;
  courseId: string;
  lessonId: string;
  programHref: string;
  /** The platform's team looking at the course. */
  preview: boolean;
  timeZone: string;
}) {
  const t = useTranslations('web.assignment');
  const { settings, sent, refusal } = assignment;
  const [last, ...earlier] = sent;
  const statusRef = useRef<HTMLHeadingElement>(null);
  // The work just handed in here: what became of it takes the focus once the server shows it.
  const [handedIn, setHandedIn] = useState<number>();
  useEffect(() => {
    if (handedIn !== undefined && sent.length > handedIn) statusRef.current?.focus();
  }, [handedIn, sent.length]);

  if (!settings && !last) return <Alert tone="info">{t('empty')}</Alert>;
  return (
    <div className="flex flex-col gap-5">
      {preview ? <Alert tone="info">{t('previewNote')}</Alert> : null}
      {last ? (
        <LastWork
          work={last}
          result={workResult(last.status, assignment.attemptsLeft)}
          attemptsLeft={assignment.attemptsLeft}
          programHref={programHref}
          timeZone={timeZone}
          headingRef={statusRef}
        />
      ) : null}
      {settings ? <Instructions assignment={assignment} settings={settings} /> : null}
      {settings && refusal === null && !preview ? (
        <WorkForm
          // A new attempt starts with empty fields.
          key={sent.length}
          place={{ courseId, lessonId }}
          assignment={assignment}
          settings={settings}
          again={last !== undefined}
          onSent={() => setHandedIn(sent.length)}
        />
      ) : null}
      {earlier.length > 0 ? (
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">{t('earlier')}</h2>
          {earlier.map((work) => (
            <EarlierWork key={work.id} work={work} timeZone={timeZone} />
          ))}
        </section>
      ) : null}
    </div>
  );
}

const TONES: Record<WorkResult, string> = {
  passed: 'border-success bg-success-background',
  returned: 'border-warning bg-warning-background',
  failed: 'border-warning bg-warning-background',
  waiting: 'border-border bg-surface-muted',
};

function useSentAt(timeZone: string): (work: SentWorkView) => string {
  const t = useTranslations('web.assignment');
  const format = useFormatter();
  return ({ sentAt, number }) =>
    t('sentAt', {
      date: format.dateTime(sentAt, { dateStyle: 'medium', timeStyle: 'short', timeZone }),
      number,
    });
}

function LastWork({
  work,
  result,
  attemptsLeft,
  programHref,
  timeZone,
  headingRef,
}: {
  work: SentWorkView;
  result: WorkResult;
  attemptsLeft: number;
  programHref: string;
  timeZone: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const t = useTranslations('web.assignment');
  const sentAt = useSentAt(timeZone);
  const points = { score: work.score ?? 0, points: work.points, pass: work.pass };
  return (
    <section className={cn('flex flex-col gap-4 rounded-xl border p-5', TONES[result])}>
      <div className="flex flex-col gap-1">
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t(`results.${result}`, points)}
        </h2>
        <p>{t(`resultTexts.${result}`, { ...points, count: attemptsLeft })}</p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {sentAt(work)}
          {work.late ? <Badge variant="warning">{t('late')}</Badge> : null}
        </p>
      </div>
      {work.comment ? <WorkText title={t('comment')}>{work.comment}</WorkText> : null}
      <details className="rounded-lg border border-border bg-surface p-4">
        <summary className={cn('cursor-pointer', linkButton)}>{t('showWork')}</summary>
        <div className="mt-4 flex flex-col gap-4">
          <WorkContent work={work} />
        </div>
      </details>
      <div>
        <Button variant="outline" asChild>
          <Link href={programHref}>{t('back')}</Link>
        </Button>
      </div>
    </section>
  );
}

function EarlierWork({ work, timeZone }: { work: SentWorkView; timeZone: string }) {
  const t = useTranslations('web.assignment');
  const sentAt = useSentAt(timeZone);
  return (
    <details className="rounded-xl border border-border p-4">
      <summary className={cn('cursor-pointer', linkButton)}>
        {t('earlierRow', { sent: sentAt(work), score: work.score ?? 0, points: work.points })}
      </summary>
      <div className="mt-4 flex flex-col gap-4">
        <WorkContent work={work} />
        {work.comment ? <WorkText title={t('comment')}>{work.comment}</WorkText> : null}
      </div>
    </details>
  );
}

function Instructions({
  assignment: { dueOn, attemptsLeft, sent },
  settings,
}: {
  assignment: StudentAssignmentView;
  settings: Settings;
}) {
  const t = useTranslations('web.assignment');
  const format = useFormatter();
  const rules = [
    dueOn
      ? t('rules.due', {
          date: format.dateTime(new Date(`${dueOn}T00:00:00Z`), {
            dateStyle: 'long',
            timeZone: 'UTC',
          }),
        })
      : t('rules.noDue'),
    sent.length === 0
      ? t('rules.attempts', { count: attemptsLeft })
      : t('rules.left', { count: attemptsLeft }),
    t('rules.pass', { pass: settings.pass, points: settings.points }),
  ];
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border p-5">
      <h2 className="text-lg font-semibold">{t('instructions')}</h2>
      <p className="break-words whitespace-pre-line">{settings.instructions}</p>
      <ul
        aria-label={t('rules.label')}
        className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-4 text-sm font-medium"
      >
        {rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      {dueOn ? <p className="text-sm text-text-secondary">{t('rules.lateNote')}</p> : null}
    </section>
  );
}

/**
 * The page's links while there is something to lose: Next.js follows them without the browser's own question. Answers
 * the link that was clicked, until it is followed or given up.
 */
function useLinkGuard(active: boolean) {
  const [link, setLink] = useState<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const ask = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const clicked = event.target instanceof Element ? event.target.closest('a') : null;
      if (!clicked?.href || clicked.target === '_blank' || clicked.hasAttribute('download')) return;
      // Another site's page is left with the browser's question; a place on this page is not left at all.
      if (clicked.origin !== location.origin) return;
      if (clicked.hash && clicked.pathname === location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      setLink(clicked);
    };
    document.addEventListener('click', ask, true);
    return () => document.removeEventListener('click', ask, true);
  }, [active]);
  return { link, setLink };
}

const FILE_REFUSALS: readonly string[] = [
  'invalid-type',
  'too-large',
  'empty',
] satisfies FileRefusal[];

/** "Twoja praca": a file or a recording, a text and a message, and "Oddaj zadanie". */
function WorkForm({
  place,
  assignment,
  settings,
  again,
  onSent,
}: {
  place: Place;
  assignment: StudentAssignmentView;
  settings: Settings;
  /** Earlier work needs changes. */
  again: boolean;
  onSent: () => void;
}) {
  const t = useTranslations('web.assignment');
  const tCourses = useTranslations('web.courses');
  const router = useRouter();
  const errorText = useAssignmentErrorText();
  const bytes = useBytes();
  const ids = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  const focus = useFocusRescue<HTMLDivElement>(() => headingRef.current);
  const { transfer, begin, end, cancel, announcement } = useTransfer();
  const [draft, setDraft] = useState<WorkDraft>({ text: '', message: '' });
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState<{ refusal: WorkRefusal; name?: string }>();
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const { ref: formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLFormElement>();
  const { forms } = settings;
  const { file } = assignment;
  const takesText = forms.includes('text');
  const takesRecording = forms.includes('recording');
  const takesFile = forms.includes('file') || takesRecording;
  // A file the assignment no longer takes stays in sight, so it can be removed.
  const showsFile = takesFile || file !== null;
  const formats = acceptedFormats(settings);
  const maxBytes = settings.megabytes * MEGABYTE;
  const unsaved =
    !pending &&
    (transfer !== null || recording || draft.text.trim() !== '' || draft.message.trim() !== '');
  useLeaveWarning(unsaved);
  const { link, setLink } = useLinkGuard(unsaved);
  const leavingRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (link) leavingRef.current = link;
  }, [link]);

  const allErrors = workErrors(draft, {
    forms,
    file: transfer ? 'uploading' : recording ? 'recording' : file ? 'ready' : 'none',
  });
  const errors = submitted ? allErrors : {};
  const workError = errorText(errors.work);

  /** Another tab, or the creator, got further: the page shows where the work is now. */
  function refuse(refusal: WorkRefusal, name?: string) {
    if (isOutdated(refusal)) router.refresh();
    else setRefused({ refusal, name });
  }

  async function send(picked: File | undefined, kind: FileKind): Promise<boolean> {
    if (!picked || transfer || pendingRef.current) return false;
    setRefused(undefined);
    // What an earlier try to hand in lacked may be this file.
    setSubmitted(false);
    const problem = fileRefusal(settings, { name: picked.name, size: picked.size, kind });
    if (problem) {
      setRefused({ refusal: problem, name: picked.name });
      return false;
    }
    const result = await sendWorkFile(place, picked, kind, begin(picked));
    const cancelled = !result.ok && result.refusal === 'cancelled';
    end(result.ok ? 'done' : cancelled ? 'cancelled' : 'failed');
    if (!result.ok && !cancelled) refuse(result.refusal, picked.name);
    return result.ok;
  }

  async function remove(fileId: string) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setRefused(undefined);
    const own = { lessonId: place.lessonId, fileId };
    const result = await removeWorkFileAction(own).catch(() => null);
    pendingRef.current = false;
    setPending(false);
    if (result?.ok) return;
    if (result?.refusal === 'not-found') router.refresh();
    else refuse(result?.refusal ?? 'unexpected');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current) return;
    setSubmitted(true);
    setRefused(undefined);
    if (Object.keys(allErrors).length > 0) {
      focusFirstInvalid();
      return;
    }
    pendingRef.current = true;
    setPending(true);
    const result = await submitWorkAction(place, {
      text: takesText ? draft.text : '',
      message: draft.message,
    }).catch(() => null);
    if (result?.ok) {
      // Stays busy: the work's state replaces the form.
      onSent();
      return;
    }
    pendingRef.current = false;
    setPending(false);
    refuse(result?.refusal ?? 'unexpected');
  }

  const refusalText = (): string => {
    if (!refused) return '';
    const { refusal, name } = refused;
    return FILE_REFUSALS.includes(refusal) && name
      ? t(`fileRefusals.${refusal as FileRefusal}`, {
          name,
          types: typeList(formats),
          max: bytes(maxBytes),
        })
      : t(`refusals.${refusal}`);
  };

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={submit}
      aria-labelledby={`${ids}-title`}
      className="flex flex-col gap-5 rounded-xl border border-border p-5"
    >
      <h2 id={`${ids}-title`} className="text-lg font-semibold">
        {t(again ? 'formAgain' : 'form')}
      </h2>
      {refused ? <RefusalRow>{refusalText()}</RefusalRow> : null}
      {showsFile ? (
        <div {...focus} className="flex flex-col gap-3">
          {/* A failed "Oddaj zadanie" focuses the heading, whose name then holds the error. */}
          <div
            ref={headingRef}
            role="group"
            tabIndex={-1}
            aria-labelledby={workError ? `${ids}-work ${ids}-work-error` : `${ids}-work`}
            aria-invalid={workError ? true : undefined}
            className="rounded-sm text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <p id={`${ids}-work`}>
              {t(
                takesRecording
                  ? forms.includes('file')
                    ? 'fileOrRecording'
                    : 'recording'
                  : 'file',
              )}
            </p>
          </div>
          <UploadStatus text={announcement} />
          {transfer ? (
            <div className="rounded-lg border border-border px-3 py-2.5">
              <UploadProgress transfer={transfer} onCancel={cancel} />
            </div>
          ) : null}
          {file && !transfer ? (
            <WorkFileBox file={file}>
              <button
                type="button"
                onClick={() => void remove(file.id)}
                aria-label={t('removeFile', { name: file.name })}
                className={linkButton}
              >
                {t('remove')}
              </button>
            </WorkFileBox>
          ) : null}
          {takesFile && !file && !transfer && !recording ? (
            <>
              <input
                ref={inputRef}
                type="file"
                hidden
                accept={formats.map((format) => `.${format}`).join(',')}
                onChange={(event) => {
                  const picked = event.target.files?.[0];
                  event.target.value = '';
                  void send(picked, 'file');
                }}
              />
              <DropZone
                title={t.rich('drop', {
                  pick: (chunks) => (
                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      className={linkButton}
                    >
                      {chunks}
                    </button>
                  ),
                })}
                hint={t('dropHint', { types: typeList(formats), max: bytes(maxBytes) })}
                onFiles={([picked]) => void send(picked, 'file')}
              />
            </>
          ) : null}
          {takesRecording && !file && (recording || !transfer) ? (
            <Recorder
              maxBytes={maxBytes}
              sending={transfer !== null}
              onOpenChange={setRecording}
              onUse={(made: File, kind: RecordingKind) => send(made, kind)}
            />
          ) : null}
          {workError ? (
            <p id={`${ids}-work-error`} className="text-sm text-danger-foreground">
              {workError}
            </p>
          ) : null}
        </div>
      ) : null}
      {takesText ? (
        <FormField
          id={`${ids}-text`}
          label={t(takesFile ? 'textOptional' : 'text')}
          aside={tCourses('counter', { count: draft.text.length, max: ANSWER_MAX_LENGTH })}
          error={errorText(errors.text)}
        >
          {(field) => (
            <Textarea
              {...field}
              required={!takesFile}
              rows={8}
              value={draft.text}
              onChange={(event) => setDraft((value) => ({ ...value, text: event.target.value }))}
            />
          )}
        </FormField>
      ) : null}
      <FormField
        id={`${ids}-message`}
        label={t('messageOptional')}
        aside={tCourses('counter', { count: draft.message.length, max: MESSAGE_MAX_LENGTH })}
        error={errorText(errors.message)}
      >
        {(field) => (
          <Textarea
            {...field}
            rows={3}
            value={draft.message}
            onChange={(event) => setDraft((value) => ({ ...value, message: event.target.value }))}
          />
        )}
      </FormField>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" aria-busy={pending || undefined}>
          {t('submit')}
        </Button>
        <span className="text-sm text-text-secondary">{t('submitNote')}</span>
      </div>
      <ConfirmDialog
        open={link !== null}
        onOpenChange={(open) => {
          if (!open) setLink(null);
        }}
        title={t('leave.title')}
        description={t('leave.text')}
        confirmLabel={t('leave.confirm')}
        cancelLabel={t('leave.stay')}
        closeLabel={tCourses('close')}
        tone="danger"
        onConfirm={() => {
          if (link) router.push(link.href);
          return Promise.resolve();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          leavingRef.current?.focus();
        }}
      />
    </form>
  );
}
