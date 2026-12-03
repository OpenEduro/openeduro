import { headingLevel, plainText } from './page-content';
import { walkBlocks } from './page-walk';

/**
 * The page's headings in order, and what search engines and screen readers would miss (PLAN 1.10 B2, ADR 0022):
 * no `h1` or more than one, and a level skipped on the way down (an `h2` followed by an `h4`).
 */
export interface OutlineHeading {
  id: string;
  level: number;
  text: string;
}

export type OutlineWarning =
  | { kind: 'noH1' }
  | { kind: 'manyH1'; count: number }
  | { kind: 'skippedLevel'; id: string; from: number; to: number };

export function headingOutline(data: unknown): {
  headings: OutlineHeading[];
  warnings: OutlineWarning[];
} {
  const headings: OutlineHeading[] = [];
  let blocks = 0;
  walkBlocks(data, ({ type, props }) => {
    blocks += 1;
    if (type !== 'Heading') return;
    headings.push({
      id: typeof props.id === 'string' ? props.id : '',
      // An unknown level renders as h2, so it counts as one.
      level: Number(headingLevel(props.level).slice(1)),
      text: plainText(props.text),
    });
  });
  const warnings: OutlineWarning[] = [];
  const h1Count = headings.filter(({ level }) => level === 1).length;
  if (blocks > 0 && h1Count === 0) warnings.push({ kind: 'noH1' });
  if (h1Count > 1) warnings.push({ kind: 'manyH1', count: h1Count });
  headings.forEach((heading, index) => {
    const previous = headings[index - 1];
    if (previous && heading.level > previous.level + 1) {
      warnings.push({
        kind: 'skippedLevel',
        id: heading.id,
        from: previous.level,
        to: heading.level,
      });
    }
  });
  return { headings, warnings };
}
