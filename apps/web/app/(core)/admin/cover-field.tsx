'use client';

import { FILE_RULES } from '@openeduro/files/rules';
import { Button, Thumbnail } from '@openeduro/ui';
import { ImageIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { fileProblem, typeList } from '../../../lib/media-forms';
import { sendFile } from '../../../lib/upload';
import {
  abortCoverAction,
  completeCoverAction,
  removeCoverAction,
  startCoverAction,
} from './cover-actions';

const TYPES = Object.keys(FILE_RULES.image.types);
const ACCEPT = TYPES.map((type) => `.${type}`).join(',');

/**
 * "Okładka" of a product or course (ADR 0035): picked from the computer, saved at once (not with the form), shown in
 * the list and the editor; removing it brings back the kind's icon. The photo of the catalogue's header (ADR 0041) is
 * the same field with its own texts, shown round.
 */
export function CoverField({
  item,
  mediaBase,
  initial,
}: {
  item: { kind: 'course' | 'product'; id: string } | { kind: 'catalogue' };
  /** Where the platform's images are served (`/media/<tenant>`). */
  mediaBase: string;
  initial: string | null;
}) {
  const photo = item.kind === 'catalogue';
  const t = useTranslations(photo ? 'web.settings.brand.photo' : 'web.cover');
  const tMedia = useTranslations('web.media');
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const statusId = useId();
  const [fileId, setFileId] = useState(initial);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  // "Usuń" clicked again before the first answer removes once.
  const removing = useRef(false);

  async function pick(file: File) {
    const local = fileProblem('image', file);
    if (local) {
      setProblem(tMedia(`notices.${local}`));
      return;
    }
    setProblem(null);
    setProgress(0);
    const result = await sendFile(file, {
      start: () => startCoverAction({ name: file.name, size: file.size }),
      complete: (id) => completeCoverAction(item, id),
      abort: abortCoverAction,
      onProgress: (sent) =>
        setProgress(Math.min(100, Math.round((sent / Math.max(1, file.size)) * 100))),
    }).catch(() => null);
    setProgress(null);
    if (result?.ok) {
      setFileId(result.value.fileId);
      setProblem(null);
      setStatus(t('uploaded'));
      return;
    }
    setProblem(tMedia(`notices.${result?.ok === false ? result.notice : 'unexpected'}`));
  }

  async function remove() {
    if (removing.current) return;
    removing.current = true;
    const result = await removeCoverAction(item).catch(() => null);
    removing.current = false;
    if (result?.ok) {
      setFileId(null);
      setProblem(null);
      setStatus(t('removed'));
      return;
    }
    setProblem(tMedia(`notices.${result?.ok === false ? result.notice : 'unexpected'}`));
  }

  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium text-text-primary">{t('label')}</span>
      <div className="flex items-center gap-4">
        <Thumbnail
          src={fileId ? `${mediaBase}/${fileId}` : null}
          alt=""
          fallback={<ImageIcon />}
          className={photo ? 'aspect-square w-24 rounded-full' : 'w-32'}
        />
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={progress !== null}
              aria-describedby={`${hintId} ${statusId}`}
              onClick={() => input.current?.click()}
            >
              {fileId ? t('replace') : t('choose')}
            </Button>
            {fileId ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => void remove()}>
                {t('remove')}
              </Button>
            ) : null}
          </div>
          <p id={hintId} className="text-xs text-text-secondary">
            {t('hint', { types: typeList(TYPES), max: '10 MB' })}
          </p>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }}
      />
      <p id={statusId} role="status" className="text-xs text-text-secondary">
        {progress !== null ? t('uploading', { percent: progress }) : status}
      </p>
      {problem ? (
        <p role="alert" className="text-xs text-danger-foreground">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
