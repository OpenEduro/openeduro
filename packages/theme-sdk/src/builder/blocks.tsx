import { LESSON_BLOCK_TYPES } from '@openeduro/page-document/lesson';
import type { Config, Data, DefaultComponentProps, Fields, Slot } from '@puckeditor/core';
import { Fragment, isValidElement, type ReactNode } from 'react';
import { installedThemeBlocks } from '../installed';
import { THEME_RENDERS } from '../renders';
import { ICONS, iconName } from './icons';
import { OfferBlock, ProgramBlock, offerOf, type OfferViews } from './offer';
import type { SignUpView } from './sign-up';
import { LazySignUpForm } from './sign-up-lazy';
import {
  containerLabel,
  containerTag,
  definitionItems,
  headingLevel,
  linkAttributes,
  plainText,
  tableData,
  type ContainerTag,
  type HeadingLevel,
} from '@openeduro/page-document/content';
import { withClasses, type StyleClass } from '@openeduro/page-document/styles/classes';
import type { Device } from '@openeduro/page-document/styles/devices';
import type { Declarations, Styles } from '@openeduro/page-document/styles/model';
import { mapBlocks } from '@openeduro/page-document/walk';
import {
  inlineTextNode,
  richTextNode,
  sanitizeRichTextHtml,
} from '@openeduro/page-document/rich-text';

/**
 * Every block carries its styles per device and state (ADR 0020); the page's stylesheet is compiled from them. Since
 * B4 (ADR 0026) it may also use the page's classes and carry its own CSS per device.
 */
interface Styled {
  styles: Styles;
  classes?: string[];
  css?: Partial<Record<Device, string>>;
}
/**
 * Props are stored as typed here. Text edited in place (rich text, a heading, a label) is the exception at render
 * time: in the editor, Puck passes its in-place editor as an element instead, so blocks render such a prop through
 * `richTextNode` or `inlineTextNode`, never as it is.
 */
export interface ContainerProps extends Styled {
  tag: ContainerTag;
  /** The name screen readers announce for the area; a navigation needs one. */
  label: string;
  items: Slot;
}
export interface HeadingProps extends Styled {
  text: string;
  level: HeadingLevel;
}
export interface TextProps extends Styled {
  /** The editor's HTML, rendered through the rich text allowlist (ADR 0022). */
  text: string;
}
export interface QuoteProps extends Styled {
  /** The editor's HTML, rendered through the rich text allowlist (ADR 0022). */
  quote: string;
  source: string;
}
export interface DefinitionListProps extends Styled {
  items: { term: string; description: string }[];
}
export type DividerProps = Styled;
export interface TableProps extends Styled {
  caption: string;
  headerRow: boolean;
  headerColumn: boolean;
  rows: { cells: { text: string }[] }[];
}
export interface DetailsProps extends Styled {
  summary: string;
  open: boolean;
  items: Slot;
}
export interface IconProps extends Styled {
  icon: string;
  /** Empty for a decorative icon, hidden from screen readers. */
  label: string;
}
export interface ButtonProps extends Styled {
  label: string;
  href: string;
  newTab: boolean;
  rel: string[];
}
/** An image of the page: the files module's id with its size in pixels (ADR 0027). */
export interface ImageRef {
  fileId: string;
  width: number;
  height: number;
}
export interface ImageProps extends Styled {
  image: ImageRef | null;
  /** What the image shows, for screen readers and search engines; empty only when it is decorative. */
  alt: string;
  decorative: boolean;
}
/** The price and purchase of what the page sells, or of another item (ADR 0043). */
export interface OfferProps extends Styled {
  /** `course:<id>` or `product:<id>`; empty for the page's own item. */
  item: string;
  /** The button's text; empty for the usual one. */
  label: string;
}
export type ProgramProps = Styled;
/** The form that gives the page's free product (ADR 0044). */
export interface SignUpProps extends Styled {
  /** The button's text; empty for the usual one. */
  label: string;
}
export interface RootProps {
  title: string;
  description: string;
  /** The image shown when the page is shared (Open Graph). */
  ogImage?: ImageRef | null;
  /** Keeps the page out of search engines. */
  noindex?: boolean;
  /** The page's reusable classes (B4). */
  classes?: StyleClass[];
  /** The page's own CSS (B4). */
  css?: string;
}

interface Components {
  Container: ContainerProps;
  Heading: HeadingProps;
  Text: TextProps;
  Quote: QuoteProps;
  DefinitionList: DefinitionListProps;
  Divider: DividerProps;
  Table: TableProps;
  Details: DetailsProps;
  Icon: IconProps;
  Button: ButtonProps;
  Image: ImageProps;
  Offer: OfferProps;
  Program: ProgramProps;
  SignUp: SignUpProps;
}
export type BuilderConfig = Config<Components, RootProps>;
export type BlockType = keyof Components;

/**
 * What the builder edits and renders (ADR 0031): a page of the platform (the default), or a lesson's content, shown
 * inside the student area under the lesson's title, with only the blocks lessons allow.
 */
export type BuilderVariant = 'page' | 'lesson';

/** The blocks of a variant: every block for a page; for a lesson, only those `LESSON_BLOCK_TYPES` allows. */
export function variantBlocks<C extends Record<BlockType, unknown>>(
  components: C,
  variant: BuilderVariant,
): C {
  if (variant === 'page') return components;
  const allowed: readonly string[] = LESSON_BLOCK_TYPES;
  // Puck's type wants every block; a lesson's config lacks those lessons do not allow, and Puck renders nothing for
  // a block it does not know.
  return Object.fromEntries(
    Object.entries(components).filter(([type]) => allowed.includes(type)),
  ) as C;
}

const px = (value: number) => ({ value, unit: 'px' as const });

/**
 * The blocks' base look, exactly as `builder.css` gives it (keep the two in step). The editor shows these values for
 * what a block does not set, starts a partial edit (one side of the padding) from them and checks contrast with them.
 */
export const BASE_LOOK: Record<BlockType, Declarations> = {
  Container: { display: 'block' },
  Heading: { fontSize: px(32) },
  Text: { fontSize: px(16) },
  Quote: { fontSize: px(20), padding: { top: px(0), right: px(0), bottom: px(0), left: px(20) } },
  DefinitionList: {},
  Divider: { color: { token: 'border' } },
  Table: { fontSize: px(16) },
  Details: { padding: { top: px(12), right: px(16), bottom: px(12), left: px(16) } },
  Icon: { fontSize: px(24), display: 'inline-block' },
  Button: {
    fontSize: px(16),
    padding: { top: px(12), right: px(20), bottom: px(12), left: px(20) },
    color: { token: 'primaryForeground' },
    backgroundColor: { token: 'primary' },
    display: 'inline-block',
  },
  Image: {},
  Offer: {
    fontSize: px(16),
    padding: { top: px(20), right: px(20), bottom: px(20), left: px(20) },
    display: 'block',
  },
  Program: { fontSize: px(16) },
  SignUp: {
    fontSize: px(16),
    padding: { top: px(20), right: px(20), bottom: px(20), left: px(20) },
    display: 'block',
  },
};

/**
 * A stored page. Treat it as untrusted: the blocks check every value before it reaches the HTML, the stylesheet is
 * compiled from checked values only, and the page's structure (known block types, slots that are lists) is checked
 * when it is saved (pages module, ADR 0019).
 */
export type BuilderData = Data<Components, RootProps>;

/** The props that hold the editor's HTML (ADR 0022). */
const RICH_TEXT_PROPS: Partial<Record<BlockType, readonly string[]>> = {
  Text: ['text'],
  Quote: ['quote'],
};

/**
 * The page as the editor gets it. Puck's in-place rich text editor sets the stored HTML as HTML until it loads, so
 * the editor gets a copy whose rich text went through the allowlist (ADR 0022). The public page renders rich text
 * through the allowlist anyway.
 */
export function editorSafeData(data: BuilderData): BuilderData {
  const safe = mapBlocks(data, ({ type, props }) => {
    const names = Object.hasOwn(RICH_TEXT_PROPS, type)
      ? RICH_TEXT_PROPS[type as BlockType]
      : undefined;
    if (!names) return props;
    return {
      ...props,
      ...Object.fromEntries(names.map((name) => [name, sanitizeRichTextHtml(props[name])])),
    };
  });
  return safe as unknown as BuilderData;
}

/**
 * The render needs only a block's slot fields, to render the blocks nested in it; the editor declares every field
 * (editor-config.tsx). Puck's type asks for all of them, hence the cast. Never a `richtext` field here: Puck would
 * then render the stored HTML itself, as HTML (ADR 0022).
 */
const slotsOnly = <Props extends DefaultComponentProps>(
  fields: Partial<Fields<Props>>,
): Fields<Props> => fields as Fields<Props>;

/** What the page that renders the blocks gives them through Puck's metadata. */
export interface PageMetadata {
  /** Where the page's images are served (`/media/<tenant>`); without it (the sandbox) images are not shown. */
  mediaBase?: string;
  /** What the page sells, as it is now (ADR 0043); without it the blocks of an item show nothing. */
  offers?: OfferViews;
  /** The form of the page's free product (ADR 0044). */
  signUp?: SignUpView;
  /** Said in the editor by those blocks while there is nothing to show. */
  offerMissing?: string;
  /** The same for the form of a free product (ADR 0044). */
  signUpMissing?: string;
}

const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SIDE = 20_000;
const side = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_SIDE;

/** A stored image reference that is safe to put in a URL, or null. */
export function imageRef(value: unknown): ImageRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { fileId, width, height } = value as Record<string, unknown>;
  return typeof fileId === 'string' && FILE_ID.test(fileId) && side(width) && side(height)
    ? { fileId, width: width as number, height: height as number }
    : null;
}

/** An image's address under the page's media base. */
export const imageSrc = (mediaBase: string, image: ImageRef) => `${mediaBase}/${image.fileId}`;

/** Where each variant's images are served: a page's under `/media/<tenant>`, a lesson's under `/learn/media/<lesson>`. */
const MEDIA_BASES: Record<BuilderVariant, RegExp> = {
  page: /^\/media\/[0-9a-f-]{36}$/,
  lesson: /^\/learn\/media\/[0-9a-f-]{36}$/,
};

const mediaBaseOf = (metadata: unknown, variant: BuilderVariant): string | undefined => {
  const base =
    typeof metadata === 'object' && metadata !== null
      ? (metadata as PageMetadata).mediaBase
      : undefined;
  return typeof base === 'string' && MEDIA_BASES[variant].test(base) ? base : undefined;
};

/** An item's view for a block, and what the editor says without one. */
const offerBlock = (
  { id, classes }: { id: string; classes?: string[] },
  puck: { metadata: unknown; isEditing: boolean },
  item: unknown,
) => {
  const metadata = (puck.metadata ?? {}) as PageMetadata;
  return {
    id,
    classes,
    offer: offerOf(metadata.offers, item),
    missing: puck.isEditing ? (metadata.offerMissing ?? '') : undefined,
  };
};

/** A name for screen readers, or none. */
const ariaLabel = (value: unknown) => plainText(value).trim() || undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One item of a stored list, or nothing: a stored page is untrusted. */
const itemOf = (list: unknown, index: number): Record<string, unknown> | undefined => {
  const item: unknown = Array.isArray(list) ? list[index] : undefined;
  return isRecord(item) ? item : undefined;
};

/**
 * Text shown in a cell, a caption or a definition: in the editor, Puck's in-place field for it (the raw prop is then
 * an element); otherwise the checked text.
 */
const editable = (raw: unknown, text: string): ReactNode => (isValidElement(raw) ? raw : text);

/**
 * A table in a box that scrolls sideways on a narrow screen. The box takes keyboard focus, so the table can be
 * scrolled without a mouse (WCAG 2.1.1), and is named by the caption when there is one. Each row carries its
 * position in the data (`data-oe-row`), which its height targets in the stylesheet.
 */
export function TableBlock({
  id,
  caption,
  headerRow,
  headerColumn,
  rows,
  classes,
  overlay,
}: TableProps & {
  id: string;
  /** What the editor shows over the table (handles to size its columns and rows); nothing on the page. */
  overlay?: ReactNode;
}) {
  const table = tableData({ caption, headerRow, headerColumn, rows });
  const captionId = `${id}-caption`;
  const hasCaption = table.caption !== '' || isValidElement(caption);
  const content = (row: number, column: number, text: string) =>
    editable(itemOf(itemOf(rows, row)?.cells, column)?.text, text);
  const cells = (texts: string[], row: number) =>
    texts.map((text, column) =>
      (table.headerRow && row === 0) || (table.headerColumn && column === 0) ? (
        <th key={column} scope={table.headerRow && row === 0 ? 'col' : 'row'}>
          {content(row, column, text)}
        </th>
      ) : (
        <td key={column}>{content(row, column, text)}</td>
      ),
    );
  const [head, ...rest] = table.rows;
  const firstBodyRow = table.headerRow ? 1 : 0;
  const body = table.headerRow ? rest : table.rows;
  return (
    <div
      className="oe-table-scroll"
      tabIndex={0}
      {...(hasCaption ? { role: 'region', 'aria-labelledby': captionId } : {})}
    >
      <table className={withClasses('oe-table', classes)} data-oe-id={id}>
        {hasCaption ? <caption id={captionId}>{editable(caption, table.caption)}</caption> : null}
        {table.headerRow && head ? (
          <thead>
            <tr data-oe-row={0}>{cells(head, 0)}</tr>
          </thead>
        ) : null}
        <tbody>
          {body.map((texts, index) => (
            <tr key={index} data-oe-row={firstBodyRow + index}>
              {cells(texts, firstBodyRow + index)}
            </tr>
          ))}
        </tbody>
      </table>
      {overlay}
    </div>
  );
}

const THEME_COMPONENTS = Object.fromEntries(
  installedThemeBlocks.map(({ type, fields }) => [
    type,
    {
      render: ({
        id,
        classes,
        ...props
      }: { id: string; classes?: unknown } & Record<string, unknown>) =>
        THEME_RENDERS[type]?.({
          fields: Object.fromEntries(
            Object.keys(fields).map((name) => [name, plainText(props[name]).trim()]),
          ),
          element: {
            className: withClasses(`oe-theme-block oe-${type}`, classes),
            'data-oe-id': id,
          },
        }) ?? <></>,
    },
  ]),
);

/**
 * How the prototype's blocks render (PLAN 1.9 and 1.10, ADR 0019, 0020 and 0022), for the server and the editor
 * alike. No client code here, and no fields but the slots: the public page imports only this, so it ships none of
 * the editor.
 *
 * Each block's element carries `data-oe-id`, which the compiled stylesheet targets; `oe-*` classes give the base look
 * (`builder.css`). Text is text, rich text goes through its allowlist, links are checked, tags and icons come from
 * fixed lists. Styles may hide a block per device (with a warning in the editor), never change its content.
 *
 * A lesson's content (`variant` `lesson`, ADR 0031) sits inside the student area, which has its own `<main>` and the
 * lesson's title as the h1: its root is a plain container, a stored h1 shows as an h2, its images come from
 * `/learn/media/<lesson>`, and it knows only the blocks lessons allow.
 */
export function renderConfig(variant: BuilderVariant = 'page'): BuilderConfig {
  const lesson = variant === 'lesson';
  const config: BuilderConfig = {
    // A page is the document's main content (a landmark for screen readers and search engines).
    root: {
      render: ({ children }) =>
        lesson ? (
          <div className="oe-page">{children}</div>
        ) : (
          <main className="oe-page">{children}</main>
        ),
    },
    components: {
      Container: {
        fields: slotsOnly<ContainerProps>({ items: { type: 'slot' } }),
        render: ({ id, tag, label, classes, items: Items }) => (
          <Items
            as={containerTag(tag)}
            className={withClasses('oe-container', classes)}
            data-oe-id={id}
            aria-label={containerLabel(tag, label)}
          />
        ),
      },
      Heading: {
        render: ({ id, text, level, classes }) => {
          const stored = headingLevel(level);
          const Tag = lesson && stored === 'h1' ? 'h2' : stored;
          return (
            <Tag className={withClasses('oe-heading', classes)} data-oe-id={id}>
              {inlineTextNode(text)}
            </Tag>
          );
        },
      },
      Text: {
        render: ({ id, text, classes }) => (
          <div className={withClasses('oe-text', classes)} data-oe-id={id}>
            {richTextNode(text)}
          </div>
        ),
      },
      Quote: {
        render: ({ id, quote, source, classes }) => (
          <figure className={withClasses('oe-quote', classes)} data-oe-id={id}>
            <blockquote>{richTextNode(quote)}</blockquote>
            {/* In the editor the source is always there to type into; on the page, only when given. */}
            {isValidElement(source) || plainText(source).trim() ? (
              <figcaption>{inlineTextNode(source)}</figcaption>
            ) : null}
          </figure>
        ),
      },
      DefinitionList: {
        render: ({ id, items, classes }) => (
          <dl className={withClasses('oe-definitions', classes)} data-oe-id={id}>
            {definitionItems(items).map(({ term, description }, index) => (
              <Fragment key={index}>
                <dt>{editable(itemOf(items, index)?.term, term)}</dt>
                <dd>{editable(itemOf(items, index)?.description, description)}</dd>
              </Fragment>
            ))}
          </dl>
        ),
      },
      Divider: {
        render: ({ id, classes }) => (
          <hr className={withClasses('oe-divider', classes)} data-oe-id={id} />
        ),
      },
      Table: { render: (props) => <TableBlock {...props} /> },
      Details: {
        fields: slotsOnly<DetailsProps>({ items: { type: 'slot' } }),
        render: ({ id, summary, open, classes, items: Items, puck }) => (
          // Always open in the editor, so its content can be edited.
          <details
            className={withClasses('oe-details', classes)}
            data-oe-id={id}
            open={open === true || puck.isEditing}
          >
            <summary>{inlineTextNode(summary)}</summary>
            <Items className="oe-details-body" />
          </details>
        ),
      },
      Icon: {
        render: ({ id, icon, label, classes, puck }) => {
          const name = iconName(icon);
          if (!name) {
            return puck.isEditing ? (
              <span className="oe-icon oe-icon-missing" data-oe-id={id} />
            ) : (
              <></>
            );
          }
          const Icon = ICONS[name];
          const accessibleName = ariaLabel(label);
          return (
            <span className={withClasses('oe-icon', classes)} data-oe-id={id}>
              <Icon
                size="1em"
                focusable="false"
                {...(accessibleName
                  ? { role: 'img', 'aria-label': accessibleName }
                  : { 'aria-hidden': true })}
              />
            </span>
          );
        },
      },
      Image: {
        render: ({ id, image, alt, decorative, classes, puck }) => {
          const ref = imageRef(image);
          const base = mediaBaseOf(puck.metadata, variant);
          if (!ref || !base) {
            return puck.isEditing ? (
              <span className="oe-image oe-image-missing" data-oe-id={id} />
            ) : (
              <></>
            );
          }
          return (
            <img
              className={withClasses('oe-image', classes)}
              data-oe-id={id}
              src={imageSrc(base, ref)}
              width={ref.width}
              height={ref.height}
              // A decorative image is hidden from screen readers; any other is described.
              alt={decorative === true ? '' : plainText(alt).trim()}
              loading="lazy"
              decoding="async"
            />
          );
        },
      },
      Offer: {
        render: ({ item, label, puck, ...props }) => (
          <OfferBlock {...offerBlock(props, puck, item)} label={label} />
        ),
      },
      Program: {
        render: ({ puck, ...props }) => <ProgramBlock {...offerBlock(props, puck, '')} />,
      },
      SignUp: {
        render: ({ id, label, classes, puck }) => {
          const { signUp, signUpMissing } = (puck.metadata ?? {}) as PageMetadata;
          if (!signUp) {
            return puck.isEditing ? (
              <div className="oe-offer-missing" data-oe-id={id}>
                {signUpMissing}
              </div>
            ) : (
              <></>
            );
          }
          return (
            <div id={id} className={withClasses('oe-sign-up', classes)} data-oe-id={id}>
              {signUp.closed === null ? (
                <LazySignUpForm id={id} label={plainText(label).trim()} view={signUp} />
              ) : (
                <p className="oe-sign-up-title">{signUp.closed}</p>
              )}
            </div>
          );
        },
      },
      Button: {
        render: ({ id, label, href, newTab, rel, classes, puck }) => {
          const link = linkAttributes({ href, newTab, rel });
          // Without a valid address there is no link: the public page shows nothing rather than a dead button,
          // and the editor shows the label so the block can still be found and fixed.
          if (!link.href && !puck.isEditing) return <></>;
          return (
            <p className="oe-button-row">
              {link.href ? (
                // The link itself is styled, so its hover and keyboard focus states apply to it.
                <a className={withClasses('oe-button', classes)} data-oe-id={id} {...link}>
                  {inlineTextNode(label)}
                </a>
              ) : (
                <span
                  className={withClasses('oe-button oe-button-unlinked', classes)}
                  data-oe-id={id}
                >
                  {inlineTextNode(label)}
                </span>
              )}
            </p>
          );
        },
      },
    },
  };
  const components = variantBlocks(config.components, variant);
  // Puck's type lists the builder's own blocks; the themes' (pages only, ADR 0040) are added past it.
  return { ...config, components: lesson ? components : { ...components, ...THEME_COMPONENTS } };
}
