'use client';

import { Input } from '@openeduro/ui';
import { createUsePuck } from '@puckeditor/core';
import { useTranslations, type TranslationValues } from 'next-intl';
import { createContext, useCallback, useContext, useId, useMemo } from 'react';
import { headingOutline } from '@openeduro/page-document/outline';
import { mapBlocks } from '@openeduro/page-document/walk';
import type { BuilderVariant } from './blocks';

const usePuck = createUsePuck();

/**
 * The name screen readers announce for a container (`aria-label`). A navigation needs one, so a page with several
 * navigations tells them apart (WCAG 1.3.1, 2.4.1); the field says so while it is empty.
 */
export function AreaLabelField({
  value,
  onChange,
}: {
  value: unknown;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('web.builder');
  const inputId = useId();
  const hintId = useId();
  const warningId = useId();
  const tag = usePuck((puck) => puck.selectedItem?.props.tag);
  const text = typeof value === 'string' ? value : '';
  const missing = tag === 'nav' && text.trim() === '';
  return (
    <div data-oe-field className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-sm font-medium text-text-primary">
        {t('fields.ariaLabel')}
      </label>
      <Input
        id={inputId}
        value={text}
        invalid={missing}
        aria-describedby={missing ? `${hintId} ${warningId}` : hintId}
        className="h-9"
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="text-xs text-text-secondary">
        {t('ariaLabelHint')}
      </p>
      <div aria-live="polite">
        {missing ? (
          <p id={warningId} className="text-xs text-warning-foreground">
            {t('navNeedsLabel')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** What the editor edits: a page, or a lesson's content (ADR 0031), whose h1 is the lesson's title. */
export const BuilderVariantContext = createContext<BuilderVariant>('page');

/**
 * The message key of the builder's `key` (under `web.builder`) in the variant: a lesson's content says "lekcja" where a
 * page says "strona", so `lesson.<key>` replaces the key where it exists. A page's texts are never replaced.
 */
export function variantKey(
  key: string,
  variant: BuilderVariant,
  has: (key: string) => boolean,
): string {
  const own = `lesson.${key}`;
  return variant === 'lesson' && has(own) ? own : key;
}

/** The builder's texts (`web.builder`) in the wording of the variant being edited (`variantKey`). */
export function useBuilderText(): (key: string, values?: TranslationValues) => string {
  const t = useTranslations('web.builder');
  const variant = useContext(BuilderVariantContext);
  return useCallback(
    (key: string, values?: TranslationValues) =>
      t(
        variantKey(key, variant, (own) => t.has(own)),
        values,
      ),
    [t, variant],
  );
}

/**
 * The document's headings as readers get them, with what they would miss. A page is checked as it is. A lesson's
 * content shows a stored h1 as an h2 (blocks.tsx), under the lesson's title, its h1: it is checked that way, and its
 * missing h1 is no warning.
 */
export function builderOutline(
  data: unknown,
  variant: BuilderVariant,
): ReturnType<typeof headingOutline> {
  if (variant === 'page') return headingOutline(data);
  const shown = mapBlocks(data, ({ type, props }) =>
    type === 'Heading' && props.level === 'h1' ? { ...props, level: 'h2' } : props,
  );
  const outline = headingOutline(shown);
  return { ...outline, warnings: outline.warnings.filter((warning) => warning.kind !== 'noH1') };
}

/**
 * The page's headings in order, with what search engines and screen readers would miss (PLAN 1.10 B2): shown for the
 * page and for a selected heading, as the level of a heading is chosen there (`builderOutline`).
 */
export function HeadingOutlinePanel() {
  const t = useBuilderText();
  const titleId = useId();
  const variant = useContext(BuilderVariantContext);
  const data = usePuck((puck) => puck.appState.data);
  const selectedType = usePuck((puck) => puck.selectedItem?.type);
  const { headings, warnings } = useMemo(() => builderOutline(data, variant), [data, variant]);
  if (selectedType !== undefined && selectedType !== 'Heading') return null;
  const textOf = (id: string) => headings.find((heading) => heading.id === id)?.text ?? '';
  return (
    <section aria-labelledby={titleId} data-oe-field className="mb-4 flex flex-col gap-2">
      <h3 id={titleId} className="text-sm font-medium text-text-primary">
        {t('outline.title')}
      </h3>
      {headings.length > 0 ? (
        <ol className="flex flex-col gap-1 text-xs text-text-secondary">
          {headings.map((heading) => (
            <li key={heading.id} style={{ paddingLeft: `${(heading.level - 1) * 12}px` }}>
              {t('outline.item', {
                level: heading.level,
                text: heading.text || t('outline.empty'),
              })}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-text-secondary">{t('outline.none')}</p>
      )}
      <div aria-live="polite" className="flex flex-col gap-1">
        {warnings.map((warning) => (
          <p
            key={warning.kind === 'skippedLevel' ? `${warning.kind}-${warning.id}` : warning.kind}
            className="text-xs text-warning-foreground"
          >
            {warning.kind === 'noH1'
              ? t('outline.noH1')
              : warning.kind === 'manyH1'
                ? t('outline.manyH1', { count: warning.count })
                : t('outline.skippedLevel', {
                    from: warning.from,
                    to: warning.to,
                    text: textOf(warning.id),
                  })}
          </p>
        ))}
      </div>
    </section>
  );
}
