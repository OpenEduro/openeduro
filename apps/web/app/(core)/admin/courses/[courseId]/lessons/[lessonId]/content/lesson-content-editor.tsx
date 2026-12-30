'use client';

import { Button, Dialog } from '@openeduro/ui';
import { X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { validateDocument } from '@openeduro/page-document/document';
import {
  closeChoice,
  useAutosave,
  type Autosave,
  type SaveAnswer,
} from '../../../../../../../../lib/builder-autosave';
import {
  lessonEditorPath,
  lessonMediaBase,
  type CourseFailure,
} from '../../../../../../../../lib/course-forms';
import { sameJson, savedAgo } from '../../../../../../../../lib/page-forms';
import { BUILDER_IMAGE_RULES } from '../../../../../../../../lib/builder-images';
import { sendFile } from '../../../../../../../../lib/upload';
import type { BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import { BuilderEditor } from '@openeduro/theme-sdk/builder/editor';
import type { PageImages } from '@openeduro/theme-sdk/builder/image-field';
import { usePanelState } from '@openeduro/theme-sdk/builder/styles/panel-state';
import {
  abortLessonImageAction,
  completeLessonImageAction,
  lessonContentAction,
  saveLessonContentAction,
  startLessonImageAction,
} from './actions';

/** How often "Zapisano … temu" is brought up to date. */
const CLOCK_MS = 10_000;

/** What the autosave makes of a save action's failure. */
function saveAnswer(failure: CourseFailure): SaveAnswer {
  return {
    ok: false,
    reason: failure.kind === 'refused' ? failure.refusal : 'failed',
  };
}

/**
 * "Zapisano 12 s temu", kept up to date; null before the content's first save. Also null until the editor runs in the
 * browser: the server's clock is not the browser's, so the page as the server rendered it shows no time.
 */
function useSavedText(savedAt: Date | null): string | null {
  const locale = useLocale();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const clock = setInterval(tick, CLOCK_MS);
    return () => clearInterval(clock);
  }, []);
  if (!savedAt || !now) return null;
  const { value, unit } = savedAgo(savedAt, now > savedAt ? now : savedAt);
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }).format(
    value,
    unit,
  );
}

/** The content's save state and the editor's X in the top bar (CLAUDE.md, full-screen editors). */
function TopBar({ autosave, closePath }: { autosave: Autosave<BuilderData>; closePath: string }) {
  const t = useTranslations('web.courses.content');
  const refusals = useTranslations('courses.errors');
  const router = useRouter();
  const { announce } = usePanelState();
  const savedText = useSavedText(autosave.savedAt);

  // A finished save is announced once, without the time that keeps changing on screen.
  const shownState = useRef(autosave.state);
  useEffect(() => {
    if (shownState.current === 'saving' && autosave.state === 'saved') {
      announce(t('savedAnnouncement'));
    }
    shownState.current = autosave.state;
  }, [autosave.state, announce, t]);

  useEffect(() => {
    if (autosave.state === 'failed') announce(t('saveFailed'));
    if (autosave.state === 'conflict') announce(t('conflict.title'));
    if (autosave.state === 'refused' && autosave.refusal) announce(refusals(autosave.refusal));
  }, [autosave.state, autosave.refusal, announce, t, refusals]);

  const [confirmingLeave, setConfirmingLeave] = useState(false);

  function leave() {
    autosave.leave();
    router.push(closePath);
    router.refresh();
  }

  function reload() {
    autosave.leave();
    window.location.reload();
  }

  async function close() {
    // Unsaved changes keep the editor open: leaving would lose them. A refused change cannot be saved as it is, and
    // says why: leaving without it is the creator's choice, asked first.
    const saved = await autosave.flush();
    const choice = closeChoice({
      saved,
      pending: autosave.pending(),
      refused: autosave.refused(),
    });
    if (choice === 'leave') leave();
    else if (choice === 'confirm') setConfirmingLeave(true);
    else announce(t('closeFailed'));
  }

  const troubled =
    autosave.state === 'failed' || autosave.state === 'refused' || autosave.state === 'conflict';
  const stateText =
    autosave.state === 'saved'
      ? savedText
        ? t('saved', { when: savedText })
        : t('autosave')
      : autosave.state === 'failed'
        ? t('saveFailed')
        : autosave.state === 'refused' && autosave.refusal
          ? refusals(autosave.refusal)
          : autosave.state === 'conflict'
            ? t('conflict.short')
            : t('saving');
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <span
        className={`text-xs whitespace-nowrap ${troubled ? 'text-danger-foreground' : 'text-text-secondary'}`}
      >
        {stateText}
      </span>
      {autosave.state === 'failed' ? (
        <Button size="sm" variant="outline" onClick={() => void autosave.flush()}>
          {t('retry')}
        </Button>
      ) : null}
      <Button size="icon" variant="ghost" aria-label={t('close')} onClick={() => void close()}>
        <X aria-hidden="true" />
      </Button>
      <Dialog
        open={confirmingLeave}
        onOpenChange={setConfirmingLeave}
        title={t('leaveUnsaved.title')}
        description={t('leaveUnsaved.description')}
        closeLabel={t('leaveUnsaved.stay')}
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmingLeave(false)}>
              {t('leaveUnsaved.stay')}
            </Button>
            <Button variant="destructive" onClick={leave}>
              {t('leaveUnsaved.leave')}
            </Button>
          </>
        }
      />
      {/* Saving has stopped: every way out of the dialog (its button, X, Escape) loads the content again. */}
      <Dialog
        open={autosave.state === 'conflict'}
        onOpenChange={(open) => {
          if (!open) reload();
        }}
        title={t('conflict.title')}
        closeLabel={t('conflict.reload')}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{refusals('conflict')}</p>
          <div className="flex justify-end">
            <Button onClick={reload}>{t('conflict.reload')}</Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

export interface LessonContentEditorProps {
  lesson: { id: string; courseId: string; title: string };
  /** The content's revision the editor loaded; a save from an older one is refused. */
  revision: number;
  /** When the content was saved last, or null before its first save. */
  savedAt: string | null;
  data: BuilderData;
}

/**
 * The lesson's content in the page builder's lesson variant (PLAN 2.3c, ADR 0031): saved as it changes, its images
 * uploaded as the lesson's own (`lesson-image`, shown through `/learn/media/<lesson>`), X back to the lesson editor.
 */
export function LessonContentEditor({ lesson, revision, savedAt, data }: LessonContentEditorProps) {
  const lessonId = lesson.id;
  const initialSavedAt = useMemo(() => (savedAt ? new Date(savedAt) : null), [savedAt]);
  const save = useCallback(
    async (loaded: number, document: BuilderData): Promise<SaveAnswer | null> => {
      const result = await saveLessonContentAction(lessonId, loaded, document).catch(() => null);
      if (!result) return null;
      return result.ok ? { ok: true, ...result.value } : saveAnswer(result.failure);
    },
    [lessonId],
  );
  // A save whose answer was lost arrived when the server holds what it sent.
  const arrived = useCallback(
    async (sent: BuilderData): Promise<number | null> => {
      const server = await lessonContentAction(lessonId).catch(() => null);
      if (!server?.ok) return null;
      const check = validateDocument(sent);
      return check.ok && sameJson(check.document, server.value.document)
        ? server.value.revision
        : null;
    },
    [lessonId],
  );
  const autosave = useAutosave<BuilderData>({
    initialRevision: revision,
    initialSavedAt,
    save,
    arrived,
  });
  const mediaBase = lessonMediaBase(lessonId);
  const images = useMemo<PageImages>(
    () => ({
      ...BUILDER_IMAGE_RULES,
      mediaBase,
      upload: (file, onProgress) =>
        sendFile(file, {
          start: () => startLessonImageAction({ name: file.name, size: file.size }),
          complete: (fileId) => completeLessonImageAction(lessonId, fileId),
          abort: abortLessonImageAction,
          onProgress: (sent) =>
            onProgress(Math.min(100, Math.round((sent / Math.max(1, file.size)) * 100))),
        }),
    }),
    [mediaBase, lessonId],
  );
  const metadata = useMemo(() => ({ mediaBase }), [mediaBase]);
  return (
    <BuilderEditor
      variant="lesson"
      data={data}
      title={lesson.title}
      metadata={metadata}
      images={images}
      onChange={autosave.change}
      actions={
        <TopBar autosave={autosave} closePath={lessonEditorPath(lesson.courseId, lesson.id)} />
      }
    />
  );
}
