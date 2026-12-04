'use client';

import { cn, Button } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import {
  fileProblem,
  transferEnd,
  type LogoView,
  type MediaNotice,
} from '../../../../lib/media-forms';
import { sendFile } from '../../../../lib/upload';
import {
  linkButton,
  UploadProgress,
  UploadStatus,
  useFocusRescue,
  useLeaveWarning,
  useTransfer,
} from '../media-ui';
import {
  abortLogoUploadAction,
  completeLogoUploadAction,
  removeLogoAction,
  startLogoUploadAction,
} from './actions';

/**
 * Mockup Onboarding3, step "Marka": "Wgraj logo" (SVG or PNG, at least 256×256 px, up to 2 MB), then the file with its
 * size and "Usuń". The logo is saved as soon as it is uploaded, so skipping the step keeps it; leaving the step
 * while it is on its way stops the upload.
 */
export function LogoField({
  logo,
  onChange,
}: {
  logo: LogoView | null;
  onChange: (logo: LogoView | null) => void;
}) {
  const t = useTranslations('web.onboarding.brand');
  const tMedia = useTranslations('web.media');
  const ids = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const focus = useFocusRescue<HTMLDivElement>((field) => field?.querySelector('button') ?? null);
  const { transfer, begin, end, cancel, announcement } = useTransfer();
  const [refusal, setRefusal] = useState<'invalid' | 'tooLarge' | MediaNotice | null>(null);
  const [removing, setRemoving] = useState(false);
  useLeaveWarning(transfer !== null);

  async function send(file: File) {
    setRefusal(null);
    const problem = fileProblem('logo', file);
    if (problem) {
      setRefusal(problem === 'tooLarge' ? 'tooLarge' : 'invalid');
      return;
    }
    const { onProgress, signal } = begin(file);
    const result = await sendFile(file, {
      start: () => startLogoUploadAction({ name: file.name, size: file.size }),
      complete: completeLogoUploadAction,
      abort: abortLogoUploadAction,
      onProgress,
      signal,
    });
    end(transferEnd(result));
    if (result.ok) onChange(result.value);
    else if (result.notice !== 'cancelled') {
      setRefusal(result.notice === 'invalidFile' ? 'invalid' : result.notice);
    }
  }

  async function remove() {
    if (removing) return;
    setRemoving(true);
    setRefusal(null);
    const result = await removeLogoAction().catch(() => null);
    setRemoving(false);
    if (result?.ok) onChange(null);
    else setRefusal(result?.notice ?? 'unexpected');
  }

  const refusalText =
    refusal === 'invalid'
      ? t('logoInvalid')
      : refusal === 'tooLarge'
        ? t('logoTooLarge')
        : refusal
          ? tMedia(`notices.${refusal}`, { max: 0 })
          : null;

  return (
    <div className="flex flex-col gap-2" {...focus}>
      <UploadStatus text={announcement} />
      <input
        ref={inputRef}
        type="file"
        hidden
        accept=".png,.svg,image/png,image/svg+xml"
        aria-describedby={refusalText ? `${ids}-error` : undefined}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void send(file);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        {transfer ? (
          <UploadProgress transfer={transfer} onCancel={cancel} />
        ) : logo ? (
          <>
            <span className="font-medium break-all">
              {t('logoFile', { name: logo.name, width: logo.width, height: logo.height })}
            </span>
            <button
              type="button"
              onClick={() => void remove()}
              aria-label={t('logoRemoveLabel')}
              aria-busy={removing || undefined}
              className={cn(linkButton, 'text-danger-foreground')}
            >
              {t('logoRemove')}
            </button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              onClick={() => inputRef.current?.click()}
              aria-describedby={[`${ids}-rules`, refusalText ? `${ids}-error` : '']
                .filter(Boolean)
                .join(' ')}
              className="border-dashed"
            >
              {t('logoUpload')}
            </Button>
            <span id={`${ids}-rules`} className="text-sm text-text-secondary">
              {t('logoRules')}
            </span>
          </>
        )}
      </div>
      {refusalText ? (
        <p id={`${ids}-error`} role="alert" className="text-sm text-danger-foreground">
          {refusalText}
        </p>
      ) : null}
    </div>
  );
}
