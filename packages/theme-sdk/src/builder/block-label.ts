import { useLocale } from 'next-intl';
import { useCallback } from 'react';
import { themeBlockOf } from '../installed';
import type { BlockType } from './blocks';
import { STYLE_PROPERTIES } from './editor-config';
import { useBuilderText } from './editor-fields';

/** A block's name in the interface's language: the builder's own or a theme's; undefined for an unknown type. */
export function useBlockLabel(): (type: unknown) => string | undefined {
  const t = useBuilderText();
  const language = useLocale() === 'en' ? 'en' : 'pl';
  return useCallback(
    (type: unknown) =>
      typeof type === 'string' && Object.hasOwn(STYLE_PROPERTIES, type)
        ? t(`blocks.${type as BlockType}`)
        : themeBlockOf(type)?.label[language],
    [t, language],
  );
}
