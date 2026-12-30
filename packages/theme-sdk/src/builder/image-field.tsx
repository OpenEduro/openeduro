'use client';

import { Button, Checkbox } from '@openeduro/ui';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useId, useRef, useState } from 'react';
import { imageRef, imageSrc, type ImageRef } from './blocks';
import { usePanelState } from './styles/panel-state';

/** The refusals of an image, as message keys of `web.media.notices`. */
export type ImageNotice =
  | 'invalidType'
  | 'tooLarge'
  | 'empty'
  | 'invalidFile'
  | 'notUploaded'
  | 'notFound'
  | 'tooManyFiles'
  | 'noAccount'
  | 'bunnyUnreachable'
  | 'limitReached'
  | 'uploadFailed'
  | 'cancelled'
  | 'unexpected';

export type ImageUpload = { ok: true; value: ImageRef } | { ok: false; notice: ImageNotice };

/**
 * How the builder of a stored page uploads images (PLAN 4, ADR 0027): to the files module, then as one of the page's
 * images. The sandbox (`/dev/builder`) has none, so its image fields say so.
 */
export interface PageImages {
  /** File extensions the platform takes, and their names as people know them. */
  extensions: readonly string[];
  typeNames: string;
  /** Why a file would be refused, checked before it is sent; null when it would not. */
  problem: (file: File) => ImageNotice | null;
  /** Where the platform's page images are served (`/media/<tenant>`). */
  mediaBase: string;
  upload: (file: File, onProgress: (percent: number) => void) => Promise<ImageUpload>;
}

export const PageImagesContext = createContext<PageImages | null>(null);

/** An image of a block or the page's sharing image: picked from the computer, shown small, removed. */
export function ImageField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: unknown;
  onChange: (image: ImageRef | null) => void;
}) {
  const t = useTranslations('web.builder.image');
  const tMedia = useTranslations('web.media');
  const images = useContext(PageImagesContext);
  const { announce } = usePanelState();
  const hintId = useId();
  const statusId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const image = imageRef(value);

  async function pick(file: File) {
    if (!images) return;
    const local = images.problem(file);
    if (local) {
      setProblem(tMedia(`notices.${local}`));
      return;
    }
    setProblem(null);
    setProgress(0);
    const result = await images.upload(file, setProgress).catch(() => null);
    setProgress(null);
    if (result?.ok) {
      onChange(result.value);
      announce(t('uploaded'));
      return;
    }
    setProblem(tMedia(`notices.${result?.ok === false ? result.notice : 'unexpected'}`));
  }

  if (!images) {
    return (
      <div data-oe-field className="flex flex-col gap-1">
        <span className="text-sm font-medium text-text-primary">{label}</span>
        <p className="text-xs text-text-secondary">{t('unavailable')}</p>
      </div>
    );
  }
  const describedBy = [hint ? hintId : null, statusId].filter(Boolean).join(' ');
  return (
    <div data-oe-field className="flex flex-col gap-2">
      <span className="text-sm font-medium text-text-primary">{label}</span>
      {hint ? (
        <p id={hintId} className="text-xs text-text-secondary">
          {hint}
        </p>
      ) : null}
      {image ? (
        <div className="flex items-center gap-3">
          {/* A preview of the chosen image; the page describes it with its own text. */}
          <img
            src={imageSrc(images.mediaBase, image)}
            alt=""
            className="size-16 rounded-md border border-border object-cover"
          />
          <span className="text-xs text-text-secondary tabular-nums">
            {t('size', { width: image.width, height: image.height })}
          </span>
        </div>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={images.extensions.map((extension) => `.${extension}`).join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void pick(file);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={progress !== null}
          aria-describedby={describedBy}
          // The visible word starts the accessible name, which says which image (WCAG 2.5.3).
          aria-label={image ? t('replace', { label }) : t('choose', { label })}
          onClick={() => input.current?.click()}
        >
          {image ? t('replaceShort') : t('chooseShort')}
        </Button>
        {image ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={t('remove', { label })}
            onClick={() => onChange(null)}
          >
            {t('removeShort')}
          </Button>
        ) : null}
      </div>
      <p id={statusId} className="text-xs text-text-secondary">
        {progress !== null
          ? t('uploading', { percent: progress })
          : problem
            ? null
            : t('types', { types: images.typeNames, max: '10 MB' })}
      </p>
      {problem ? (
        <p role="alert" className="text-xs text-danger-foreground">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** "Obraz dekoracyjny": a decorative image needs no description, any other does (WCAG 1.1.1). */
export function DecorativeField({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (decorative: boolean) => void;
}) {
  const t = useTranslations('web.builder.image');
  const id = useId();
  const hintId = useId();
  return (
    <div data-oe-field className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={value === true}
          aria-describedby={hintId}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
        <label htmlFor={id} className="text-sm text-text-primary">
          {t('decorative')}
        </label>
      </div>
      <p id={hintId} className="text-xs text-text-secondary">
        {t('decorativeHint')}
      </p>
    </div>
  );
}
