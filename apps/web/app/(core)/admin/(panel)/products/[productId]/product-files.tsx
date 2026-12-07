'use client';

import { FILE_RULES } from '@openeduro/files/rules';
import { PRODUCT_FILES_MAX } from '@openeduro/products/rules';
import { Button, cn, Dialog, FormField, Input, useSnackbar } from '@openeduro/ui';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { fileProblem, typeList, type FileProblem } from '../../../../../../lib/media-forms';
import {
  fileStep,
  productFileNameError,
  type Direction,
  type ProductFieldError,
  type ProductFileNotice,
} from '../../../../../../lib/product-forms';
import { UploadFailed, uploadInParts } from '../../../../../../lib/upload';
import {
  DropZone,
  linkButton,
  RefusalRow,
  UploadProgress,
  UploadStatus,
  useBytes,
  useFocusRescue,
  useLeaveWarning,
  useRefusalText,
  useTransfer,
  type TransferHandle,
} from '../../../media-ui';
import { useProductErrorText } from '../editor-errors';
import type { ProductFileView } from './editor-types';
import {
  abortProductFileAction,
  completeProductFileAction,
  moveProductFileAction,
  removeProductFileAction,
  renameProductFileAction,
  signProductFilePartAction,
  startProductFileAction,
  type ProductFileResult,
} from './file-actions';

const RULE = FILE_RULES.product;
const TYPES = typeList(Object.keys(RULE.types));
const UNEXPECTED: ProductFileResult = { ok: false, notice: 'unexpected' };

/** A refusal of a module while the parts are on their way. */
class Refused extends Error {
  readonly notice: ProductFileNotice;

  constructor(notice: ProductFileNotice) {
    super(notice);
    this.name = 'Refused';
    this.notice = notice;
  }
}

/**
 * Sends a file straight to storage in the parts the server signs one by one (ADR 0025), then hands it to the product.
 * A transfer that fails or is cancelled is aborted, so storage keeps nothing of it.
 */
async function sendProductFile(
  productId: string,
  file: File,
  { onProgress, signal }: TransferHandle,
): Promise<ProductFileResult> {
  const started = await startProductFileAction(productId, {
    name: file.name,
    size: file.size,
  }).catch(() => null);
  if (!started) return UNEXPECTED;
  if (!started.ok) return started;
  const fileId = started.value;
  try {
    const parts = await uploadInParts({
      file,
      stored: [],
      signPart: async (part) => {
        const signed = await signProductFilePartAction(productId, fileId, part);
        if (!signed.ok) throw new Refused(signed.notice);
        return signed.value;
      },
      onProgress,
      signal,
    });
    if (signal.aborted) throw new UploadFailed(true);
    return (
      (await completeProductFileAction(productId, fileId, parts).catch(() => null)) ?? UNEXPECTED
    );
  } catch (error) {
    await abortProductFileAction(productId, fileId).catch(() => undefined);
    if (signal.aborted) return { ok: false, notice: 'cancelled' };
    return { ok: false, notice: error instanceof Refused ? error.notice : 'uploadFailed' };
  }
}

type Refusal =
  { kind: 'problem'; problem: FileProblem } | { kind: 'notice'; notice: ProductFileNotice };

interface RefusedFile {
  key: string;
  name: string;
  refusal: Refusal;
}

/**
 * Mockup `ProductEditor`, tab "Zawartość" of a file product: "Pliki produktu" with signed download links, ↑ and ↓ to
 * order them (no dragging needed), "Zmień nazwę" in a dialog, "Usuń", and a drop zone with "wybierz z dysku" for PDF,
 * EPUB, ZIP and MP3 up to 2 GB, sent in parts. Each change is saved at once.
 */
export function ProductFiles({
  productId,
  files,
  onBusyChange,
}: {
  productId: string;
  files: readonly ProductFileView[];
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations('web.products.editor.files');
  const tMedia = useTranslations('web.media');
  const ids = useId();
  const bytes = useBytes();
  const refusalText = useRefusalText();
  const snackbar = useSnackbar();
  const inputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLParagraphElement>(null);
  const focus = useFocusRescue<HTMLDivElement>(() => headingRef.current);
  const { transfer, begin, end, cancel, announcement } = useTransfer(onBusyChange);
  const [refused, setRefused] = useState<readonly RefusedFile[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ProductFileView | null>(null);
  const moved = useRef<{ id: string; direction: Direction } | null>(null);
  const counter = useRef(0);
  useLeaveWarning(transfer !== null);
  const full = files.length >= PRODUCT_FILES_MAX;

  // After ↑ or ↓, the keyboard stays on the moved file: on the same arrow, or the other one at an end.
  useEffect(() => {
    const last = moved.current;
    if (!last) return;
    moved.current = null;
    const same = document.getElementById(`${ids}-${last.id}-${last.direction}`);
    const other = document.getElementById(
      `${ids}-${last.id}-${last.direction === 'up' ? 'down' : 'up'}`,
    );
    const target = same instanceof HTMLButtonElement && !same.disabled ? same : other;
    target?.focus();
  }, [files, ids]);

  function refuse(name: string, refusal: Refusal) {
    counter.current += 1;
    const key = `${counter.current}`;
    setRefused((current) => [...current, { key, name, refusal }]);
  }

  async function sendAll(picked: readonly File[]) {
    let room = PRODUCT_FILES_MAX - files.length;
    for (const file of picked) {
      const problem = fileProblem('product', file);
      if (problem) {
        refuse(file.name, { kind: 'problem', problem });
        continue;
      }
      if (room <= 0) {
        refuse(file.name, { kind: 'notice', notice: 'tooManyFiles' });
        continue;
      }
      const handle = begin(file);
      const result = await sendProductFile(productId, file, handle);
      // A cancel is not a failure (no alert).
      end(result.ok ? 'done' : result.notice === 'cancelled' ? 'cancelled' : 'failed');
      if (result.ok) room -= 1;
      // A cancelled file stops the ones after it too.
      else if (result.notice === 'cancelled') return;
      else refuse(file.name, { kind: 'notice', notice: result.notice });
    }
  }

  async function run(file: ProductFileView, action: () => Promise<ProductFileResult>) {
    if (busy) return false;
    setBusy(file.id);
    const result = await action().catch(() => null);
    setBusy(null);
    if (!result?.ok) refuse(file.name, { kind: 'notice', notice: result?.notice ?? 'unexpected' });
    return Boolean(result?.ok);
  }

  async function move(file: ProductFileView, direction: Direction) {
    const index = fileStep(files, file.id, direction);
    if (index === null) return;
    moved.current = { id: file.id, direction };
    if (!(await run(file, () => moveProductFileAction(productId, file.id, index)))) {
      moved.current = null;
    }
  }

  function noticeText(notice: ProductFileNotice): string {
    return notice === 'tooManyFiles' || notice === 'lastFile'
      ? t(`notices.${notice}`, { max: PRODUCT_FILES_MAX })
      : tMedia(`notices.${notice}`);
  }

  function refusalNode(row: RefusedFile): ReactNode {
    if (row.refusal.kind === 'problem') {
      return refusalText(row.refusal, { name: row.name, types: TYPES, maxBytes: RULE.maxBytes });
    }
    return (
      <>
        <strong className="font-semibold">{row.name}</strong>
        {' — '}
        {noticeText(row.refusal.notice)}
      </>
    );
  }

  const arrow = (file: ProductFileView, index: number, direction: Direction) => (
    <Button
      id={`${ids}-${file.id}-${direction}`}
      variant="ghost"
      size="icon"
      disabled={direction === 'up' ? index === 0 : index === files.length - 1}
      aria-busy={busy === file.id || undefined}
      aria-label={t(direction === 'up' ? 'moveUp' : 'moveDown', { name: file.name })}
      onClick={() => void move(file, direction)}
    >
      {direction === 'up' ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}
    </Button>
  );

  return (
    <div {...focus} className="flex flex-col gap-3">
      <p
        id={`${ids}-title`}
        ref={headingRef}
        tabIndex={-1}
        className="rounded-sm text-sm font-medium text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t('title')}
      </p>
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple
        accept={Object.keys(RULE.types)
          .map((extension) => `.${extension}`)
          .join(',')}
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = '';
          void sendAll(picked);
        }}
      />
      {files.length > 0 ? (
        <ul aria-labelledby={`${ids}-title`} className="flex flex-col gap-2">
          {files.map((file, index) => (
            <li
              key={file.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
            >
              {file.url ? (
                <a href={file.url} className={cn('min-w-0 break-all', linkButton)}>
                  {t('file', { name: file.name, size: bytes(file.size ?? 0) })}
                </a>
              ) : (
                <span className="min-w-0 break-all">{t('unavailable', { name: file.name })}</span>
              )}
              <span className="flex items-center gap-1">
                {arrow(file, index, 'up')}
                {arrow(file, index, 'down')}
                <button
                  type="button"
                  onClick={() => setRenaming(file)}
                  aria-label={t('renameFile', { name: file.name })}
                  className={cn(linkButton, 'px-2')}
                >
                  {t('rename')}
                </button>
                <button
                  type="button"
                  onClick={() => void run(file, () => removeProductFileAction(productId, file.id))}
                  aria-label={t('removeFile', { name: file.name })}
                  aria-busy={busy === file.id || undefined}
                  className={cn(linkButton, 'px-2')}
                >
                  {t('remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-text-secondary">{t('none')}</p>
      )}
      {refused.map((row) => (
        <RefusalRow
          key={row.key}
          action={
            <button
              type="button"
              onClick={() => setRefused((current) => current.filter((item) => item !== row))}
              aria-label={t('dismiss', { name: row.name })}
              className={cn(linkButton, 'text-danger-foreground')}
            >
              {t('remove')}
            </button>
          }
        >
          {refusalNode(row)}
        </RefusalRow>
      ))}
      <UploadStatus text={announcement} />
      {transfer ? (
        <div className="rounded-lg border border-border px-3 py-2.5">
          <UploadProgress transfer={transfer} onCancel={cancel} />
        </div>
      ) : full ? (
        <p className="text-sm text-text-secondary">{t('full', { max: PRODUCT_FILES_MAX })}</p>
      ) : (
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
          hint={t('rules', { types: TYPES, max: bytes(RULE.maxBytes), count: PRODUCT_FILES_MAX })}
          onFiles={(picked) => void sendAll(picked)}
        />
      )}
      {renaming ? (
        <RenameDialog
          productId={productId}
          file={renaming}
          onClose={(renamed) => {
            setRenaming(null);
            if (renamed) snackbar.show(t('renamed'));
          }}
        />
      ) : null}
    </div>
  );
}

/** "Zmień nazwę": the name the file is shown and downloaded under; validation applies to the dialog only. */
function RenameDialog({
  productId,
  file,
  onClose,
}: {
  productId: string;
  file: ProductFileView;
  onClose: (renamed: boolean) => void;
}) {
  const t = useTranslations('web.products.editor.files');
  const tMedia = useTranslations('web.media');
  const errorText = useProductErrorText();
  const [name, setName] = useState(file.name);
  const [error, setError] = useState<ProductFieldError>();
  const [notice, setNotice] = useState<ProductFileNotice>();
  const [pending, setPending] = useState(false);
  const formId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    // The dialog's form sits inside the editor's form in React's tree: its submit stays here.
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    const invalid = productFileNameError(name);
    setError(invalid);
    setNotice(undefined);
    if (invalid) return;
    setPending(true);
    const result = await renameProductFileAction(productId, file.id, name.trim()).catch(() => null);
    setPending(false);
    if (result?.ok) onClose(true);
    else setNotice(result?.notice ?? 'unexpected');
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose(false);
      }}
      title={t('renameTitle')}
      closeLabel={t('close')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onClose(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} aria-busy={pending || undefined}>
            {t('renameSave')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {notice ? (
          <p role="alert" className="text-sm text-danger-foreground">
            {notice === 'lastFile' || notice === 'tooManyFiles'
              ? t(`notices.${notice}`, { max: PRODUCT_FILES_MAX })
              : tMedia(`notices.${notice}`)}
          </p>
        ) : null}
        <FormField id={`${formId}-name`} label={t('renameName')} error={errorText(error)}>
          {(field) => (
            <Input
              {...field}
              required
              autoComplete="off"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(undefined);
              }}
            />
          )}
        </FormField>
      </form>
    </Dialog>
  );
}
