import type { Config, Data, DefaultComponentProps, Fields, Slot } from '@puckeditor/core';
import { headingLevel, plainText, safeHref, type HeadingLevel } from '../../../lib/page-content';
import type { Declarations, Styles } from '../../../lib/page-styles/model';

/** Every block carries its styles per device and state (ADR 0020); the page's stylesheet is compiled from them. */
interface Styled {
  styles: Styles;
}
export interface SectionProps extends Styled {
  content: Slot;
}
export interface ColumnsProps extends Styled {
  items: Slot;
}
export interface GroupProps extends Styled {
  items: Slot;
}
export interface HeadingProps extends Styled {
  text: string;
  level: HeadingLevel;
}
export interface TextProps extends Styled {
  text: string;
}
export interface ButtonProps extends Styled {
  label: string;
  href: string;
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
export type BlockType = keyof Components;

const px = (value: number) => ({ value, unit: 'px' as const });

/**
 * The blocks' base look, exactly as `builder.css` gives it (keep the two in step). The editor shows these values for
 * what a block does not set, starts a partial edit (one side of the padding) from them and checks contrast with them.
 */
export const BASE_LOOK: Record<BlockType, Declarations> = {
  Section: {
    padding: { top: px(40), right: px(40), bottom: px(40), left: px(40) },
    display: 'block',
  },
  Columns: { gridColumns: 1, display: 'grid' },
  Group: {},
  Heading: { fontSize: px(32) },
  Text: { fontSize: px(16) },
  Button: {
    fontSize: px(16),
    padding: { top: px(12), right: px(20), bottom: px(12), left: px(20) },
    color: { token: 'primaryForeground' },
    backgroundColor: { token: 'primary' },
    display: 'inline-block',
  },
};
/**
 * A stored page. Treat it as untrusted: the blocks check every value before it reaches the HTML, the stylesheet is
 * compiled from checked values only, and the page's structure (known block types, slots that are lists) is checked
 * when it is saved (pages module, ADR 0019).
 */
export type BuilderData = Data<Components, RootProps>;

/**
 * The render needs only a block's slot fields, to render the blocks nested in it; the editor declares every field
 * (editor-config.tsx). Puck's type asks for all of them, hence the cast.
 */
const slotsOnly = <Props extends DefaultComponentProps>(
  fields: Partial<Fields<Props>>,
): Fields<Props> => fields as Fields<Props>;

/**
 * How the prototype's blocks render (PLAN 1.9 and 1.10, ADR 0019 and 0020), for the server and the editor alike. No
 * client code here, and no fields but the slots: the public page imports only this, so it ships none of the editor.
 *
 * Each block's element carries `data-oe-id`, which the compiled stylesheet targets; `oe-*` classes give the base look
 * (`builder.css`). Text is text, links are checked. Styles may hide a block per device (with a warning in the
 * editor), never change its content.
 */
export function renderConfig(): BuilderConfig {
  return {
    // The page is the document's main content (a landmark for screen readers and search engines).
    root: { render: ({ children }) => <main className="oe-page">{children}</main> },
    components: {
      Section: {
        fields: slotsOnly<SectionProps>({ content: { type: 'slot' } }),
        render: ({ id, content: Content }) => (
          <Content as="section" className="oe-section" data-oe-id={id} />
        ),
      },
      Columns: {
        fields: slotsOnly<ColumnsProps>({ items: { type: 'slot' } }),
        render: ({ id, items: Items }) => <Items className="oe-columns" data-oe-id={id} />,
      },
      Group: {
        fields: slotsOnly<GroupProps>({ items: { type: 'slot' } }),
        render: ({ id, items: Items }) => <Items className="oe-group" data-oe-id={id} />,
      },
      Heading: {
        render: ({ id, text, level }) => {
          const Tag = headingLevel(level);
          return (
            <Tag className="oe-heading" data-oe-id={id}>
              {plainText(text)}
            </Tag>
          );
        },
      },
      Text: {
        render: ({ id, text }) => (
          <p className="oe-text" data-oe-id={id}>
            {plainText(text)}
          </p>
        ),
      },
      Button: {
        render: ({ id, label, href, puck }) => {
          const target = safeHref(href);
          // Without a valid address there is no link: the public page shows nothing rather than a dead button,
          // and the editor shows the label so the block can still be found and fixed.
          if (!target && !puck.isEditing) return <></>;
          return (
            <p className="oe-button-row">
              {target ? (
                // The link itself is styled, so its hover and keyboard focus states apply to it.
                <a className="oe-button" data-oe-id={id} href={target}>
                  {plainText(label)}
                </a>
              ) : (
                <span className="oe-button oe-button-unlinked" data-oe-id={id}>
                  {plainText(label)}
                </span>
              )}
            </p>
          );
        },
      },
    },
  };
}
