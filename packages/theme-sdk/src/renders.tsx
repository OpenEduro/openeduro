import type { ReactNode } from 'react';
import type { ThemeBlockType } from './theme';

/** What a theme's render gets: its fields as checked text, and the attributes its outer element has to carry. */
export interface ThemeBlockProps {
  fields: Readonly<Record<string, string>>;
  /** `data-oe-id` for the creator's styles, and the block's classes. */
  element: { className: string; 'data-oe-id': string };
}

/**
 * The renders of the installed themes' blocks (ADR 0040), for the server and the editor alike: no client code and no
 * raw HTML. A self-hosted installation adds its theme's renders here, next to `installed.ts`.
 */
export const THEME_RENDERS: Readonly<
  Record<ThemeBlockType, (props: ThemeBlockProps) => ReactNode>
> = {
  warm_Callout: ({ fields, element }) => (
    <aside {...element}>
      {fields.title ? <p className="oe-callout-title">{fields.title}</p> : null}
      {fields.text ? <p className="oe-callout-text">{fields.text}</p> : null}
    </aside>
  ),
};
