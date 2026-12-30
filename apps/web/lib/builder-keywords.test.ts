import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import pl from '../messages/pl.json';
import {
  KEYWORD_OPTIONS,
  KEYWORD_PROPERTIES,
  optionKey,
} from '@openeduro/theme-sdk/builder/keywords';
import { PROPERTY_NAMES, STYLE_GROUPS } from '@openeduro/page-document/styles/properties';

// PLAN 1.10 (B3): every property, group and keyword the panel offers has its label in Polish and English.

const LOCALES = { pl: pl.builder, en: en.builder };

const lookup = (messages: unknown, path: string[]): unknown =>
  path.reduce<unknown>(
    (node, key) =>
      typeof node === 'object' && node !== null
        ? (node as Record<string, unknown>)[key]
        : undefined,
    messages,
  );

describe('keyword options', () => {
  it('names a CSS keyword as a message key without dashes or spaces', () => {
    expect(optionKey('space-between')).toBe('spaceBetween');
    expect(optionKey('left top')).toBe('leftTop');
    expect(optionKey('inline-block')).toBe('inlineBlock');
    expect(optionKey('none')).toBe('none');
  });

  it.each(Object.entries(LOCALES))('has every label in %s', (_, messages) => {
    const missing = [
      ...PROPERTY_NAMES.map((name) => ['properties', name]),
      ...STYLE_GROUPS.map((group) => ['groups', group]),
      ...KEYWORD_PROPERTIES.flatMap((property) =>
        KEYWORD_OPTIONS[property].map((option) => ['options', property, optionKey(option)]),
      ),
    ].filter((path) => typeof lookup(messages, path) !== 'string');
    expect(missing).toEqual([]);
  });
});
