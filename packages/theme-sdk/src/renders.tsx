import type { Declarations } from '@openeduro/page-document/styles/model';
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

const px = (value: number) => ({ value, unit: 'px' as const });

/**
 * Each block's base look, exactly as `builder.css` gives it (keep the two in step): the editor starts a partial edit
 * from it and checks contrast with it, as `BASE_LOOK` does for the builder's own blocks.
 */
export const THEME_LOOKS: Readonly<Record<ThemeBlockType, Declarations>> = {
  warm_Callout: {
    padding: { top: px(16), right: px(20), bottom: px(16), left: px(20) },
    color: { token: 'textPrimary' },
    backgroundColor: { token: 'accent' },
  },
};
