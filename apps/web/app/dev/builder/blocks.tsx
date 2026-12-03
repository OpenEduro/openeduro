import type { Config, Data, DefaultComponentProps, Fields, Slot } from '@puckeditor/core';
import type { CSSProperties } from 'react';
import { headingLevel, plainText, safeHref, type HeadingLevel } from '../../../lib/page-content';
import {
  alignVars,
  columnsVars,
  fontSizeVars,
  spacingVars,
  type Align,
  type CssVars,
  type Responsive,
  type Spacing,
} from '../../../lib/responsive-values';

export interface SectionProps {
  padding: Responsive<Spacing>;
  content: Slot;
}
export interface ColumnsProps {
  columns: Responsive<number>;
  items: Slot;
}
export interface GroupProps {
  items: Slot;
}
export interface HeadingProps {
  text: string;
  level: HeadingLevel;
  fontSize: Responsive<number>;
  align: Responsive<Align>;
}
export interface TextProps {
  text: string;
  fontSize: Responsive<number>;
  align: Responsive<Align>;
}
export interface ButtonProps {
  label: string;
  href: string;
  align: Responsive<Align>;
}
export interface RootProps {
  title: string;
  description: string;
}

interface Components {
  Section: SectionProps;
  Columns: ColumnsProps;
  Group: GroupProps;
  Heading: HeadingProps;
  Text: TextProps;
  Button: ButtonProps;
}
export type BuilderConfig = Config<Components, RootProps>;
/**
 * A stored page. Treat it as untrusted: the blocks check every value before it reaches the HTML; the page's
 * structure (known block types, slots that are lists) is checked when it is saved (pages module, ADR 0019).
 */
export type BuilderData = Data<Components, RootProps>;

/**
 * The render needs only a block's slot fields, to render the blocks nested in it; the editor declares every field
 * (editor-config.tsx). Puck's type asks for all of them, hence the cast.
 */
const slotsOnly = <Props extends DefaultComponentProps>(
  fields: Partial<Fields<Props>>,
): Fields<Props> => fields as Fields<Props>;

/** Font sizes a heading and a text get when nothing valid is stored; the editor's fields show the same. */
export const HEADING_FONT_SIZE = 32;
export const TEXT_FONT_SIZE = 16;

/** Custom properties are not part of React's style type; they are the only inline styles the blocks set. */
const style = (...vars: CssVars[]): CSSProperties => Object.assign({}, ...vars) as CSSProperties;

/**
 * How the prototype's blocks render (PLAN 1.9, ADR 0019, mockup `Builder`), for the server and the editor alike.
 * No client code here, and no fields but the slots (Puck needs them to render nested blocks): the public page
 * imports only this, so it ships none of the editor.
 *
 * Everything a stored page says goes through `lib/page-content` and `lib/responsive-values` before it reaches the
 * HTML: only checked numbers and keywords become CSS, links are checked, text is text. Per-device values only change
 * styles, never content (SEO: search engines index the mobile page).
 */
export function renderConfig(): BuilderConfig {
  return {
    // The page is the document's main content (a landmark for screen readers and search engines).
    root: { render: ({ children }) => <main className="oe-page">{children}</main> },
    components: {
      Section: {
        fields: slotsOnly<SectionProps>({ content: { type: 'slot' } }),
        render: ({ padding, content: Content }) => (
          <Content as="section" className="oe-section" style={style(spacingVars(padding))} />
        ),
      },
      Columns: {
        fields: slotsOnly<ColumnsProps>({ items: { type: 'slot' } }),
        render: ({ columns, items: Items }) => (
          <Items className="oe-columns" style={style(columnsVars(columns))} />
        ),
      },
      Group: {
        fields: slotsOnly<GroupProps>({ items: { type: 'slot' } }),
        render: ({ items: Items }) => <Items className="oe-group" />,
      },
      Heading: {
        render: ({ text, level, fontSize, align }) => {
          const Tag = headingLevel(level);
          return (
            <Tag
              className="oe-heading"
              style={style(fontSizeVars(fontSize, HEADING_FONT_SIZE), alignVars(align))}
            >
              {plainText(text)}
            </Tag>
          );
        },
      },
      Text: {
        render: ({ text, fontSize, align }) => (
          <p
            className="oe-text"
            style={style(fontSizeVars(fontSize, TEXT_FONT_SIZE), alignVars(align))}
          >
            {plainText(text)}
          </p>
        ),
      },
      Button: {
        render: ({ label, href, align, puck }) => {
          const target = safeHref(href);
          // Without a valid address there is no link: the public page shows nothing rather than a dead button,
          // and the editor shows the label so the block can still be found and fixed.
          if (!target && !puck.isEditing) return <></>;
          return (
            <p className="oe-button-row" style={style(alignVars(align))}>
              {target ? (
                <a className="oe-button" href={target}>
                  {plainText(label)}
                </a>
              ) : (
                <span className="oe-button oe-button-unlinked">{plainText(label)}</span>
              )}
            </p>
          );
        },
      },
    },
  };
}
