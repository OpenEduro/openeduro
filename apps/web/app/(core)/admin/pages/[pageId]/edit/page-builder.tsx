'use client';

import type { PageStatus } from '@openeduro/pages/rules';
import { Alert, Button, Dialog } from '@openeduro/ui';
import { X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { validatePageDocument } from '@openeduro/theme-sdk/installed';
import { sameJson, savedAgo } from '../../../../../../lib/page-forms';
import { BUILDER_IMAGE_RULES } from '../../../../../../lib/builder-images';
import { sendFile } from '../../../../../../lib/upload';
import type { BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import { BuilderEditor } from '@openeduro/theme-sdk/builder/editor';
import type { EditorTheme } from '@openeduro/theme-sdk/builder/theme-context';
import type { SignUpView } from '@openeduro/theme-sdk/builder/sign-up';
import type { OfferViews } from '@openeduro/theme-sdk/builder/offer';
import type { PageOffers } from '@openeduro/theme-sdk/builder/offer-field';
import type { PageImages } from '@openeduro/theme-sdk/builder/image-field';
import { usePanelState } from '@openeduro/theme-sdk/builder/styles/panel-state';
import {
  abortPageImageAction,
  completePageImageAction,
  offerViewAction,
  pageDraftAction,
  pageVersionsAction,
  restorePageVersionAction,
  savePageDraftAction,
  setPagePublishedAction,
  startPageImageAction,
} from '../../../(panel)/pages/actions';

/** The pause after a change before the draft is saved. */
const AUTOSAVE_DELAY_MS = 1500;
/** How often "Zapisano … temu" is brought up to date. */
const CLOCK_MS = 10_000;
const PAGES_PATH = '/admin/pages';

type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed' | 'refused' | 'conflict';
/** Why the server refuses the draft as it is: sending it again changes nothing. */
type Refusal = 'invalidDocument' | 'invalidImage';

interface Autosave {
  state: SaveState;
  /** Why the draft is refused, while it is. */
  refusal: Refusal | null;
  savedAt: Date;
  /** The draft's revision the server has; the next save sends it. */
  revision: () => number;
  /** A change not saved yet, or a save on its way. */
  pending: () => boolean;
  /** The draft as it is cannot be saved: leaving loses only what the server refuses anyway. */
  refused: () => boolean;
  change: (data: BuilderData) => void;
  /** Saves at once what is not saved yet; true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** The page is left on purpose (loaded again): the browser does not ask first. */
  leave: () => void;
}

/**
 * The draft's autosave: a change is saved after a short pause, one request at a time, with the revision the server
 * gave last. A refusal because the page changed elsewhere (`conflict`) stops saving until the page is loaded again;
 * but when the answer to an earlier save was lost, the server's draft is compared first, as that save may be the
 * change it reports.
 */
function useAutosave(pageId: string, initialRevision: number, initialSavedAt: Date): Autosave {
  const [state, setState] = useState<SaveState>('saved');
  const [refusal, setRefusalState] = useState<Refusal | null>(null);
  const refusalRef = useRef<Refusal | null>(null);
  const setRefusal = useCallback((value: Refusal | null) => {
    refusalRef.current = value;
    setRefusalState(value);
  }, []);
  const [savedAt, setSavedAt] = useState(initialSavedAt);
  const revision = useRef(initialRevision);
  const latest = useRef<BuilderData | null>(null);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopped = useRef(false);
  const leaving = useRef(false);
  // A save that was sent but whose answer never came: it may or may not have arrived.
  const uncertain = useRef<BuilderData | null>(null);

  /** Whether the save whose answer was lost arrived: then the server's revision is ours. */
  const arrived = useCallback(
    async (sent: BuilderData): Promise<boolean> => {
      const server = await pageDraftAction(pageId).catch(() => null);
      if (!server?.ok) return false;
      const check = validatePageDocument(sent);
      if (!check.ok || !sameJson(check.document, server.value.draft)) return false;
      revision.current = server.value.revision;
      return true;
    },
    [pageId],
  );

  const send = useCallback(
    async (data: BuilderData): Promise<boolean> => {
      const result = await savePageDraftAction(pageId, revision.current, data).catch(() => null);
      if (result?.ok) {
        revision.current = result.value.revision;
        uncertain.current = null;
        setSavedAt(new Date(result.value.savedAt));
        return true;
      }
      if (result?.failure.kind === 'notice' && result.failure.notice === 'conflict') {
        const lost = uncertain.current;
        uncertain.current = null;
        if (lost && (await arrived(lost))) return send(data);
        stopped.current = true;
        setState('conflict');
        return false;
      }
      if (
        result?.failure.kind === 'notice' &&
        (result.failure.notice === 'invalidDocument' || result.failure.notice === 'invalidImage')
      ) {
        // Not kept: the same draft would be refused again; the next change is sent as usual.
        setRefusal(result.failure.notice);
        setState('refused');
        return false;
      }
      if (result === null) uncertain.current = data;
      // Kept to be sent again with the next change or "Spróbuj ponownie".
      latest.current ??= data;
      setState('failed');
      return false;
    },
    [pageId, arrived, setRefusal],
  );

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
    const request = send(data)
      .then((saved) => {
        if (saved) setState(latest.current ? 'unsaved' : 'saved');
        return saved;
      })
      .finally(() => {
        running.current = null;
      });
    running.current = request;
    const saved = await request;
    return saved && latest.current === null;
  }, [send]);

  const change = useCallback(
    (data: BuilderData) => {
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
    return save();
  }, [save]);

  // Leaving with changes not saved yet: the browser asks first.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaving.current && (latest.current || running.current)) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    state,
    savedAt,
    revision: () => revision.current,
    refusal,
    pending: () => latest.current !== null || running.current !== null,
    refused: () => refusalRef.current !== null,
    change,
    flush,
    leave: () => {
      leaving.current = true;
    },
  };
}

/** "Zapisano 12 s temu", kept up to date. */
function useSavedText(savedAt: Date): string {
  const locale = useLocale();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), CLOCK_MS);
    return () => clearInterval(clock);
  }, []);
  const { value, unit } = savedAgo(savedAt, now > savedAt ? now : savedAt);
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }).format(
    value,
    unit,
  );
}

/** The page's state and the actions of the builder's top bar (mockup Builder). */
function TopBar({
  pageId,
  autosave,
  status,
  onStatus,
}: {
  pageId: string;
  autosave: Autosave;
  status: PageStatus;
  onStatus: (status: PageStatus) => void;
}) {
  const t = useTranslations('web.pages.builder');
  const router = useRouter();
  const { announce } = usePanelState();
  const [busy, setBusy] = useState(false);
  const savedText = useSavedText(autosave.savedAt);

  useEffect(() => {
    if (autosave.state === 'failed') announce(t('saveFailed'));
    if (autosave.state === 'conflict') announce(t('conflict.title'));
    if (autosave.state === 'refused' && autosave.refusal) {
      announce(t(`refused.${autosave.refusal}`));
    }
  }, [autosave.state, autosave.refusal, announce, t]);

  async function publish(published: boolean) {
    if (busy) return;
    setBusy(true);
    const saved = await autosave.flush();
    const result = saved ? await setPagePublishedAction(pageId, published).catch(() => null) : null;
    setBusy(false);
    if (!result?.ok) {
      announce(t('publishFailed'));
      return;
    }
    // A change saved or still on its way while publishing is not in the published version.
    const publishedRevision = result.value.revision;
    const behind =
      autosave.pending() || (publishedRevision !== null && autosave.revision() > publishedRevision);
    onStatus(published ? (behind ? 'changed' : 'published') : 'draft');
    announce(t(published ? 'publishedNow' : 'unpublishedNow'));
  }

  async function preview() {
    // Opened at once (a browser lets only a click open a tab), and pointed at the draft once it is saved.
    const tab = window.open('', '_blank');
    const saved = await autosave.flush();
    if (!tab) return;
    if (!saved) {
      // The preview would show an older draft.
      tab.close();
      announce(t('previewFailed'));
      return;
    }
    tab.opener = null;
    tab.location.href = `/admin/pages/${pageId}/preview`;
  }

  async function close() {
    // Unsaved changes keep the editor open: leaving would lose them. A refused draft cannot be saved as it is, and
    // says why: leaving is then the creator's choice.
    if ((await autosave.flush()) || autosave.refused()) router.push(PAGES_PATH);
    else announce(t('closeFailed'));
  }

  const troubled =
    autosave.state === 'failed' || autosave.state === 'refused' || autosave.state === 'conflict';
  const stateText =
    autosave.state === 'saved'
      ? t('saved', { when: savedText })
      : autosave.state === 'failed'
        ? t('saveFailed')
        : autosave.state === 'refused' && autosave.refusal
          ? t(`refused.${autosave.refusal}`)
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
      <Versions pageId={pageId} autosave={autosave} />
      <Button size="sm" variant="outline" onClick={() => void preview()}>
        {t('preview')}
      </Button>
      {status === 'draft' ? null : (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void publish(false)}>
          {t('unpublish')}
        </Button>
      )}
      <Button
        size="sm"
        disabled={busy || autosave.state === 'conflict' || status === 'published'}
        onClick={() => void publish(true)}
      >
        {status === 'published'
          ? t('publishedState')
          : t(status === 'changed' ? 'publishChanges' : 'publish')}
      </Button>
      <Button size="icon" variant="ghost" aria-label={t('close')} onClick={() => void close()}>
        <X aria-hidden="true" />
      </Button>
      <Dialog
        open={autosave.state === 'conflict'}
        onOpenChange={() => undefined}
        title={t('conflict.title')}
        closeLabel={t('conflict.reload')}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-text-secondary">{t('conflict.description')}</p>
          <div className="flex justify-end">
            <Button
              onClick={() => {
                autosave.leave();
                window.location.reload();
              }}
            >
              {t('conflict.reload')}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

interface VersionView {
  id: string;
  number: number;
  publishedAt: string;
  live: boolean;
}

/** "Historia wersji": the published versions, each can be brought back into the draft. */
function Versions({ pageId, autosave }: { pageId: string; autosave: Autosave }) {
  const t = useTranslations('web.pages.builder.versions');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const format = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale],
  );

  async function load() {
    setFailed(false);
    setVersions(null);
    const result = await pageVersionsAction(pageId).catch(() => null);
    if (result?.ok) setVersions(result.value);
    else setFailed(true);
  }

  async function restore(versionId: string) {
    if (restoring) return;
    setRestoring(true);
    const saved = await autosave.flush();
    const result = saved
      ? await restorePageVersionAction(pageId, versionId, autosave.revision()).catch(() => null)
      : null;
    if (result?.ok) {
      // The editor starts again from the restored draft.
      autosave.leave();
      window.location.reload();
      return;
    }
    setRestoring(false);
    setFailed(true);
  }

  return (
    <Dialog
      trigger={
        <Button size="sm" variant="ghost">
          {t('open')}
        </Button>
      }
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void load();
      }}
      title={t('title')}
      closeLabel={t('close')}
    >
      <div className="flex flex-col gap-3">
        {failed ? <Alert tone="error">{t('failed')}</Alert> : null}
        {versions === null && !failed ? (
          <p role="status" className="text-sm text-text-secondary">
            {t('loading')}
          </p>
        ) : null}
        {versions?.length === 0 ? (
          <p className="text-sm text-text-secondary">{t('empty')}</p>
        ) : null}
        {versions && versions.length > 0 ? (
          <>
            <p className="text-sm text-text-secondary">{t('hint')}</p>
            <ul className="flex flex-col divide-y divide-border">
              {versions.map((version) => (
                <li key={version.id} className="flex items-center gap-3 py-2">
                  <span className="flex-1 text-sm">
                    {t('version', { number: version.number })}
                    <span className="block text-xs text-text-secondary">
                      {format.format(new Date(version.publishedAt))}
                      {version.live ? ` · ${t('live')}` : ''}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={restoring}
                    onClick={() => void restore(version.id)}
                    aria-label={t('restore', { number: version.number })}
                  >
                    {t('restoreShort')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Mockup `Builder` (PLAN 4): the page's draft in the editor, saved as it changes, published from the top bar. */
export function PageBuilder({
  page,
  data,
  mediaBase,
  theme,
  offers: initialOffers,
  signUp,
  items,
}: {
  page: {
    id: string;
    name: string;
    path: string;
    revision: number;
    status: PageStatus;
    savedAt: string;
  };
  data: BuilderData;
  mediaBase: string;
  /** The platform's theme (ADR 0040). */
  theme: EditorTheme;
  /** What the page's blocks sell now, and what else they may (ADR 0043). */
  offers: OfferViews;
  /** The form of the page's free product (ADR 0044); null while it has none. */
  signUp: SignUpView | null;
  items: PageOffers['items'];
}) {
  const t = useTranslations('web.builder.offer');
  const initialSavedAt = useMemo(() => new Date(page.savedAt), [page.savedAt]);
  const autosave = useAutosave(page.id, page.revision, initialSavedAt);
  const [status, setStatus] = useState<PageStatus>(page.status);
  const { change } = autosave;
  const onChange = useCallback(
    (next: BuilderData) => {
      change(next);
      // A saved change of a published page waits for the next publication.
      setStatus((current) => (current === 'published' ? 'changed' : current));
    },
    [change],
  );
  const images = useMemo<PageImages>(
    () => ({
      ...BUILDER_IMAGE_RULES,
      mediaBase,
      upload: (file, onProgress) =>
        sendFile(file, {
          start: () => startPageImageAction({ name: file.name, size: file.size }),
          complete: (fileId) => completePageImageAction(page.id, fileId),
          abort: abortPageImageAction,
          onProgress: (sent) =>
            onProgress(Math.min(100, Math.round((sent / Math.max(1, file.size)) * 100))),
        }),
    }),
    [mediaBase, page.id],
  );
  const [views, setViews] = useState(initialOffers);
  const offers = useMemo<PageOffers>(
    () => ({
      items,
      onChoose: (item) => {
        if (item === '') return;
        // Without an answer the block says that it has nothing to show; the saved page is not affected.
        void offerViewAction(item)
          .then((result) => {
            const view = result.ok ? result.value : null;
            if (view) setViews((current) => ({ ...current, [item]: view }));
          })
          .catch(() => undefined);
      },
    }),
    [items],
  );
  const metadata = useMemo(
    () => ({
      mediaBase,
      offers: views,
      offerMissing: t('missing'),
      signUpMissing: t('signUpMissing'),
      ...(signUp ? { signUp } : {}),
    }),
    [mediaBase, views, signUp, t],
  );
  return (
    <BuilderEditor
      data={data}
      title={page.name}
      path={page.path}
      metadata={metadata}
      images={images}
      offers={offers}
      theme={theme}
      onChange={onChange}
      actions={<TopBar pageId={page.id} autosave={autosave} status={status} onStatus={setStatus} />}
    />
  );
}
