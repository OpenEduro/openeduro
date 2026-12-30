import { documentImages, withImageSizes } from '@openeduro/page-document/document';
import { Render } from '@puckeditor/core/rsc';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderConfig, type BuilderData } from './builder/blocks';
import { installedThemeBlocks, themeOf, validatePageDocument } from './installed';
import { THEME_LOOKS, THEME_RENDERS } from './renders';
import { defineTheme, type ThemeInput } from './theme';

// Blocks a theme brings (ADR 0040, D6): registered for every installed theme, whichever the platform uses.

const page = (props: Record<string, unknown> = {}, type = 'warm_Callout') => ({
  root: { props: {} },
  content: [{ type, props: { id: 'warm_Callout-1', title: 'Uwaga', text: 'Treść', ...props } }],
});
const html = (document: unknown, variant: 'page' | 'lesson' = 'page') =>
  renderToStaticMarkup(
    createElement(Render, { config: renderConfig(variant), data: document as BuilderData }),
  );

describe('a theme’s blocks', () => {
  it('each have a render and a base look, and nothing else has one', () => {
    expect(Object.keys(THEME_LOOKS).sort()).toEqual(Object.keys(THEME_RENDERS).sort());
    expect(Object.keys(THEME_RENDERS).sort()).toEqual(
      installedThemeBlocks.map(({ type }) => type).sort(),
    );
  });

  it('are accepted in a page, nested too, and their unknown props dropped', () => {
    const check = validatePageDocument(page({ other: 1 }));
    expect(check.ok && check.document.content[0]?.props).toEqual({
      id: 'warm_Callout-1',
      title: 'Uwaga',
      text: 'Treść',
    });
    const nested = {
      root: { props: {} },
      content: [{ type: 'Container', props: { id: 'C', items: page().content } }],
    };
    const nestedCheck = validatePageDocument(nested);
    expect(nestedCheck.ok).toBe(true);
    if (nestedCheck.ok) {
      expect(documentImages(nestedCheck.document)).toEqual([]);
      expect(withImageSizes(nestedCheck.document, new Map())).toEqual(nestedCheck.document);
    }
  });

  it('are refused with a value of another kind or from a theme that is not installed', () => {
    expect(validatePageDocument(page({ title: 5 })).ok).toBe(false);
    expect(validatePageDocument(page({}, 'gone_Callout')).ok).toBe(false);
    expect(validatePageDocument(page({}, 'constructor')).ok).toBe(false);
  });

  it('render their text as text on a page, and nothing in a lesson', () => {
    const attack = page({ title: '<img src=x onerror=alert(1)>' });
    expect(html(attack)).toContain('&lt;img');
    expect(html(attack)).toContain('data-oe-id="warm_Callout-1"');
    expect(html(attack, 'lesson')).not.toContain('Treść');
  });

  it('are refused by defineTheme with a name that does not fit a block id', () => {
    const warm = structuredClone(themeOf('warm')) as ThemeInput;
    const [callout] = warm.blocks ?? [];
    if (!callout) throw new Error('Warm has no block');
    expect(() => defineTheme({ ...warm, blocks: [{ ...callout, name: 'a/b' }] })).toThrow();
    expect(() => defineTheme({ ...warm, blocks: [callout, callout] })).toThrow();
  });
});
