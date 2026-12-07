'use client';

import { useGetPuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import type { BlockType } from './blocks';
import { STYLE_PROPERTIES } from './editor-config';

const isBlockType = (type: unknown): type is BlockType =>
  typeof type === 'string' && Object.hasOwn(STYLE_PROPERTIES, type);

const setIfDifferent = (element: Element, name: string, value: string) => {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
};

/**
 * Puck 0.24's own markup, made accessible where Puck has no option for it (ADR 0019 and 0024): the preview's frame
 * gets a title, the zoom its name and the loader a role; in the preview, a block's wrapper is a draggable group, not a
 * button (it holds links and text fields, and an empty block left the button nameless), and each in-place rich text
 * editor is named after its block. The attributes are set again whenever Puck draws something new.
 */
export function EditorAccessibility({ preview }: { preview: Document | undefined }) {
  const t = useTranslations('web.builder');
  const getPuck = useGetPuck();
  useEffect(() => {
    const blockName = (element: Element) => {
      const id = element.closest('[data-puck-component]')?.getAttribute('data-puck-component');
      const type = id ? getPuck().getItemById(id)?.type : undefined;
      return isBlockType(type) ? t(`blocks.${type}`) : null;
    };
    const fixEditor = () => {
      const frame = document.getElementById('preview-frame');
      if (frame) setIfDifferent(frame, 'title', t('a11y.previewTitle'));
      for (const zoom of document.querySelectorAll(
        'select[class*="ViewportControls-zoomSelect"]',
      )) {
        setIfDifferent(zoom, 'aria-label', t('a11y.zoom'));
      }
      // Puck's loader is a span with a label and no role.
      for (const loader of document.querySelectorAll('span[class*="_Loader_"][aria-label]')) {
        setIfDifferent(loader, 'role', 'status');
      }
    };
    const fixPreview = () => {
      if (!preview) return;
      for (const block of preview.querySelectorAll(
        '[data-puck-component][role="button"], [data-puck-component][aria-pressed]',
      )) {
        block.setAttribute('role', 'group');
        // A group is not pressed; dnd-kit's attribute belongs to its button role, and React sets it again when it
        // changes (after blocks are inserted, PLAN 2.3c).
        block.removeAttribute('aria-pressed');
      }
      for (const editor of preview.querySelectorAll('.ProseMirror[contenteditable="true"]')) {
        const name = blockName(editor);
        if (name && !editor.hasAttribute('aria-label')) editor.setAttribute('aria-label', name);
      }
    };
    let frame = 0;
    const fix = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        fixEditor();
        fixPreview();
      });
    };
    fix();
    const options = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'aria-pressed'],
    };
    const observers = [document.body, preview?.body].flatMap((root) => {
      if (!root) return [];
      const observer = new MutationObserver(fix);
      observer.observe(root, options);
      return [observer];
    });
    return () => {
      cancelAnimationFrame(frame);
      for (const observer of observers) observer.disconnect();
    };
  }, [preview, getPuck, t]);
  return null;
}
