import {
  LESSON_BLOCK_TYPES,
  LESSON_HEADING_LEVELS,
  LESSON_ROOT_FIELDS,
} from '@openeduro/page-document/lesson';
import type { CustomField, Fields, RichtextField } from '@puckeditor/core';
import { ICON_NAMES, type IconName } from './icons';
import {
  CONTAINER_TAGS,
  HEADING_LEVELS,
  LABELLED_CONTAINER_TAGS,
  LINK_RELS,
  MAX_DEFINITIONS,
  TABLE_LIMITS,
  type ContainerTag,
  type HeadingLevel,
  plainText,
} from '@openeduro/page-document/content';
import type { Device } from '@openeduro/page-document/styles/devices';
import type { Styles } from '@openeduro/page-document/styles/model';
import {
  GROUP_PROPERTIES,
  type PropertyName,
  type StyleGroup,
} from '@openeduro/page-document/styles/properties';
import type { Sides } from '@openeduro/page-document/styles/values';
import {
  BASE_LOOK,
  renderConfig,
  variantBlocks,
  type BlockType,
  type BuilderConfig,
  type BuilderVariant,
  type RootProps,
} from './blocks';
import { installedThemeBlocks, themeBlockOf, themeOf } from '../installed';
import { THEME_LOOKS } from '../renders';
import type { ThemeBlockType } from '../theme';
import { AreaLabelField } from './editor-fields';
import { ClassPicker, ClassesManager } from './classes-fields';
import { BlockCssField, PageCssField } from './custom-css-field';
import { StylesField } from './styles/style-panel';
import { DecorativeField, ImageField } from './image-field';
import { OfferItemField } from './offer-field';
import { EditableTable } from './table-editor';

type FieldLabel =
  | 'text'
  | 'level'
  | 'label'
  | 'href'
  | 'title'
  | 'description'
  | 'tag'
  | 'quote'
  | 'source'
  | 'items'
  | 'term'
  | 'definition'
  | 'caption'
  | 'headerRow'
  | 'headerColumn'
  | 'rows'
  | 'cells'
  | 'cell'
  | 'summary'
  | 'open'
  | 'icon'
  | 'iconLabel'
  | 'newTab'
  | 'rel'
  | 'image'
  | 'alt'
  | 'altHint'
  | 'ogImage'
  | 'ogImageHint'
  | 'noindex'
  | 'offerLabel'
  | 'signUpLabel';

/** Labels of the editor, from `web.builder`. */
export type BuilderLabel =
  | `blocks.${BlockType}`
  | `categories.${'structure' | 'text' | 'media' | 'actions' | 'sales'}`
  | `fields.${FieldLabel}`
  | `levels.${HeadingLevel}`
  | `tags.${ContainerTag}`
  | `rels.${(typeof LINK_RELS)[number]}`
  | `icons.${IconName}`
  | 'yes'
  | 'no';
export type Translate = (key: BuilderLabel) => string;

/** The style properties of some groups (ADR 0024). */
const groups = (...names: StyleGroup[]): PropertyName[] =>
  names.flatMap((group) => GROUP_PROPERTIES[group]);

/** What every block offers: hiding, its place in a container, its box, background, border, effects and motion. */
const COMMON_STYLES: readonly PropertyName[] = [
  'display',
  ...groups(
    'child',
    'spacing',
    'size',
    'position',
    'background',
    'border',
    'effects',
    'transforms',
    'transitions',
  ),
];
const TEXT_STYLES = [...COMMON_STYLES, ...groups('typography')];

/**
 * The style properties each kind of block offers (PLAN 1.10 B3): a container lays out its children, text blocks
 * have typography, a table sizes its columns and rows; an icon and a divider only take a size or a colour.
 */
export const STYLE_PROPERTIES: Record<BlockType, readonly PropertyName[]> = {
  Container: [...TEXT_STYLES, ...groups('layout')],
  Heading: TEXT_STYLES,
  Text: TEXT_STYLES,
  Quote: TEXT_STYLES,
  DefinitionList: TEXT_STYLES,
  Divider: [...COMMON_STYLES, 'color'],
  Table: [...TEXT_STYLES, ...groups('table')],
  Details: TEXT_STYLES,
  Icon: [...COMMON_STYLES, 'fontSize', 'color'],
  Button: TEXT_STYLES,
  Image: COMMON_STYLES,
  Offer: TEXT_STYLES,
  Program: TEXT_STYLES,
  SignUp: TEXT_STYLES,
};

/** The slot a container keeps its children in (`block-moves.ts`). */
export const slotOf = (type: string): string | undefined =>
  type === 'Container' || type === 'Details' ? 'items' : undefined;

/** The style properties of a block of any kind; a theme's block has a text block's. Undefined for an unknown one. */
export const stylePropertiesOf = (type: unknown): readonly PropertyName[] | undefined => {
  if (typeof type !== 'string') return undefined;
  if (Object.hasOwn(STYLE_PROPERTIES, type)) return STYLE_PROPERTIES[type as BlockType];
  return themeBlockOf(type) ? TEXT_STYLES : undefined;
};

const stylesField = (block: BlockType): CustomField<Styles> => ({
  type: 'custom',
  render: ({ value, onChange }) => (
    <StylesField
      properties={STYLE_PROPERTIES[block]}
      base={BASE_LOOK[block]}
      value={value}
      onChange={onChange}
    />
  ),
});

const themeStylesField = (type: ThemeBlockType): CustomField<Styles> => ({
  type: 'custom',
  render: ({ value, onChange }) => (
    <StylesField
      properties={TEXT_STYLES}
      base={THEME_LOOKS[type] ?? {}}
      value={value}
      onChange={onChange}
    />
  ),
});

/** A block's classes and its own CSS per device (B4, ADR 0026): every block has them, on "Zaawansowane". */
const classesField: CustomField<string[] | undefined> = {
  type: 'custom',
  render: ({ value, onChange }) => <ClassPicker value={value} onChange={onChange} />,
};
const cssField: CustomField<Partial<Record<Device, string>> | undefined> = {
  type: 'custom',
  render: ({ value, onChange }) => <BlockCssField value={value} onChange={onChange} />,
};

const areaLabelField: CustomField<string> = {
  type: 'custom',
  render: ({ value, onChange }) => <AreaLabelField value={value} onChange={onChange} />,
};

/**
 * Rich text without headings, alignment or rules: those are blocks and styles of their own (ADR 0022). A link opens
 * in the same tab and carries no `rel` unless the stored text says so; the allowlist adds `noopener noreferrer` to
 * a new tab (tiptap's default is a new tab with `nofollow`).
 */
const richTextField = (label: string): RichtextField => ({
  type: 'richtext',
  label,
  contentEditable: true,
  options: {
    heading: false,
    textAlign: false,
    horizontalRule: false,
    link: { HTMLAttributes: { target: null, rel: null } },
  },
});

const px = (value: number) => ({ value, unit: 'px' as const });
const padding = (all: number): Sides => ({
  top: px(all),
  right: px(all),
  bottom: px(all),
  left: px(all),
});

/**
 * The editor's configuration (PLAN 1.9 and 1.10, ADR 0019, 0020 and 0022): the blocks' rendering plus their fields,
 * labels, defaults and the categories of the block list. Text shown on the page is edited in place in the preview
 * (`contentEditable`); styles are edited in the panel. Only the editor imports it, so the fields and Puck's editor
 * stay out of the public page. `variant` `lesson` gives a lesson's editor (`lessonConfig`).
 */
export function editorConfig(
  t: Translate,
  variant: BuilderVariant = 'page',
  { themeId, language = 'pl' }: { themeId?: string; language?: 'pl' | 'en' } = {},
): BuilderConfig {
  const { root, components } = renderConfig(variant);
  const headingLevels = variant === 'lesson' ? LESSON_HEADING_LEVELS : HEADING_LEVELS;
  const yesNo = (label: string) => ({
    type: 'radio' as const,
    label,
    options: [
      { label: t('no'), value: false },
      { label: t('yes'), value: true },
    ],
  });
  const config: BuilderConfig = {
    root: {
      ...root,
      fields: {
        title: { type: 'text', label: t('fields.title') },
        description: { type: 'textarea', label: t('fields.description') },
        // The page's classes and its own CSS (B4).
        classes: {
          type: 'custom',
          render: ({ value, onChange }) => <ClassesManager value={value} onChange={onChange} />,
        },
        css: {
          type: 'custom',
          render: ({ value, onChange }) => <PageCssField value={value} onChange={onChange} />,
        },
        // Search engines and sharing (PLAN 4).
        ogImage: {
          type: 'custom',
          render: ({ value, onChange }) => (
            <ImageField
              label={t('fields.ogImage')}
              hint={t('fields.ogImageHint')}
              value={value}
              onChange={onChange}
            />
          ),
        },
        noindex: yesNo(t('fields.noindex')),
      },
    },
    categories: {
      structure: {
        title: t('categories.structure'),
        components: ['Container', 'Details', 'Divider'],
      },
      text: {
        title: t('categories.text'),
        components: ['Heading', 'Text', 'Quote', 'DefinitionList', 'Table'],
      },
      media: { title: t('categories.media'), components: ['Image'] },
      actions: { title: t('categories.actions'), components: ['Button', 'Icon'] },
      sales: { title: t('categories.sales'), components: ['Offer', 'Program', 'SignUp'] },
    },
    components: {
      Container: {
        ...components.Container,
        label: t('blocks.Container'),
        fields: {
          tag: {
            type: 'select',
            label: t('fields.tag'),
            options: CONTAINER_TAGS.map((tag) => ({ label: t(`tags.${tag}`), value: tag })),
          },
          label: areaLabelField,
          styles: stylesField('Container'),
          classes: classesField,
          css: cssField,
          items: { type: 'slot' },
        },
        // Only a landmark is named (`containerLabel`); the field is offered only there.
        resolveFields: ({ props }, { fields }) => {
          if (LABELLED_CONTAINER_TAGS.some((tag) => tag === props.tag)) return fields;
          return Object.fromEntries(
            Object.entries(fields).filter(([name]) => name !== 'label'),
          ) as typeof fields;
        },
        defaultProps: {
          tag: 'section',
          label: '',
          styles: { desktop: { normal: { padding: padding(40) } } },
          items: [],
        },
      },
      Heading: {
        ...components.Heading,
        label: t('blocks.Heading'),
        fields: {
          text: { type: 'text', label: t('fields.text'), contentEditable: true },
          level: {
            type: 'select',
            label: t('fields.level'),
            options: headingLevels.map((level) => ({ label: t(`levels.${level}`), value: level })),
          },
          styles: stylesField('Heading'),
          classes: classesField,
          css: cssField,
        },
        // A new heading is smaller on the phone, as in 1.9.
        defaultProps: {
          text: '',
          level: 'h2',
          styles: { mobile: { normal: { fontSize: px(26) } } },
        },
      },
      Text: {
        ...components.Text,
        label: t('blocks.Text'),
        fields: {
          text: richTextField(t('fields.text')),
          styles: stylesField('Text'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { text: '', styles: {} },
      },
      Quote: {
        ...components.Quote,
        label: t('blocks.Quote'),
        fields: {
          quote: richTextField(t('fields.quote')),
          source: { type: 'text', label: t('fields.source'), contentEditable: true },
          styles: stylesField('Quote'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { quote: '', source: '', styles: {} },
      },
      DefinitionList: {
        ...components.DefinitionList,
        label: t('blocks.DefinitionList'),
        fields: {
          items: {
            type: 'array',
            label: t('fields.items'),
            max: MAX_DEFINITIONS,
            arrayFields: {
              term: { type: 'text', label: t('fields.term'), contentEditable: true },
              description: {
                type: 'textarea',
                label: t('fields.definition'),
                contentEditable: true,
              },
            },
            defaultItemProps: { term: '', description: '' },
            getItemSummary: (item) => plainText(item?.term) || t('fields.term'),
          },
          styles: stylesField('DefinitionList'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { items: [], styles: {} },
      },
      Divider: {
        ...components.Divider,
        label: t('blocks.Divider'),
        fields: { styles: stylesField('Divider'), classes: classesField, css: cssField },
        defaultProps: { styles: {} },
      },
      Table: {
        ...components.Table,
        // Cells and caption edited in place, rows and columns added and sized on the page (table-editor.tsx).
        render: (props) => <EditableTable {...props} />,
        label: t('blocks.Table'),
        fields: {
          caption: {
            type: 'text',
            label: t('fields.caption'),
            contentEditable: true,
            placeholder: t('fields.caption'),
          },
          headerRow: yesNo(t('fields.headerRow')),
          headerColumn: yesNo(t('fields.headerColumn')),
          rows: {
            type: 'array',
            label: t('fields.rows'),
            max: TABLE_LIMITS.rows,
            arrayFields: {
              cells: {
                type: 'array',
                label: t('fields.cells'),
                max: TABLE_LIMITS.columns,
                arrayFields: {
                  text: { type: 'text', label: t('fields.cell'), contentEditable: true },
                },
                defaultItemProps: { text: '' },
                getItemSummary: (cell) => plainText(cell?.text) || t('fields.cell'),
              },
            },
            defaultItemProps: { cells: [{ text: '' }, { text: '' }] },
            // A stored page is untrusted: a row may lack its cells.
            getItemSummary: (row) =>
              (Array.isArray(row?.cells) ? row.cells : [])
                .map((cell) => plainText(cell?.text))
                .filter(Boolean)
                .join(' · ') || t('fields.rows'),
          },
          styles: stylesField('Table'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: {
          caption: '',
          headerRow: true,
          headerColumn: false,
          rows: [{ cells: [{ text: '' }, { text: '' }] }, { cells: [{ text: '' }, { text: '' }] }],
          styles: {},
        },
      },
      Details: {
        ...components.Details,
        label: t('blocks.Details'),
        fields: {
          summary: { type: 'text', label: t('fields.summary'), contentEditable: true },
          open: yesNo(t('fields.open')),
          styles: stylesField('Details'),
          classes: classesField,
          css: cssField,
          items: { type: 'slot' },
        },
        defaultProps: { summary: '', open: false, styles: {}, items: [] },
      },
      Icon: {
        ...components.Icon,
        label: t('blocks.Icon'),
        fields: {
          icon: {
            type: 'select',
            label: t('fields.icon'),
            options: ICON_NAMES.map((name) => ({ label: t(`icons.${name}`), value: name })),
          },
          label: { type: 'text', label: t('fields.iconLabel') },
          styles: stylesField('Icon'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { icon: 'star', label: '', styles: {} },
      },
      Button: {
        ...components.Button,
        label: t('blocks.Button'),
        fields: {
          label: { type: 'text', label: t('fields.label'), contentEditable: true },
          href: { type: 'text', label: t('fields.href') },
          newTab: yesNo(t('fields.newTab')),
          rel: {
            type: 'checkbox',
            label: t('fields.rel'),
            options: LINK_RELS.map((rel) => ({ label: t(`rels.${rel}`), value: rel })),
          },
          styles: stylesField('Button'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { label: '', href: '', newTab: false, rel: [], styles: {} },
      },
      Image: {
        ...components.Image,
        label: t('blocks.Image'),
        fields: {
          image: {
            type: 'custom',
            render: ({ value, onChange }) => (
              <ImageField label={t('fields.image')} value={value} onChange={onChange} />
            ),
          },
          alt: { type: 'textarea', label: t('fields.alt'), placeholder: t('fields.altHint') },
          decorative: {
            type: 'custom',
            render: ({ value, onChange }) => <DecorativeField value={value} onChange={onChange} />,
          },
          styles: stylesField('Image'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { image: null, alt: '', decorative: false, styles: {} },
      },
      Offer: {
        ...components.Offer,
        label: t('blocks.Offer'),
        fields: {
          item: {
            type: 'custom',
            render: ({ value, onChange }) => <OfferItemField value={value} onChange={onChange} />,
          },
          label: { type: 'text', label: t('fields.offerLabel') },
          styles: stylesField('Offer'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { item: '', label: '', styles: {} },
      },
      Program: {
        ...components.Program,
        label: t('blocks.Program'),
        fields: { styles: stylesField('Program'), classes: classesField, css: cssField },
        defaultProps: { styles: {} },
      },
      SignUp: {
        ...components.SignUp,
        label: t('blocks.SignUp'),
        fields: {
          label: { type: 'text', label: t('fields.signUpLabel') },
          styles: stylesField('SignUp'),
          classes: classesField,
          css: cssField,
        },
        defaultProps: { label: '', styles: {} },
      },
    },
  };
  return variant === 'lesson' ? lessonConfig(config) : withThemeBlocks(config, themeId, language);
}

/**
 * The themes' blocks in a page's editor (ADR 0040): every installed one can be edited where a page has it, and the
 * list of blocks offers only those of the platform's theme.
 */
function withThemeBlocks(
  config: BuilderConfig,
  themeId: string | undefined,
  language: 'pl' | 'en',
): BuilderConfig {
  const rendered = config.components as unknown as Record<string, object>;
  const { components } = renderConfig('page');
  const themed = installedThemeBlocks.map(({ type, label, fields }) => [
    type,
    {
      ...(components as unknown as Record<string, object>)[type],
      label: label[language],
      fields: {
        ...Object.fromEntries(
          Object.entries(fields).map(([name, field]) => [
            name,
            { type: field.kind, label: field.label[language] },
          ]),
        ),
        styles: themeStylesField(type),
        classes: classesField,
        css: cssField,
      },
      defaultProps: {
        ...Object.fromEntries(Object.keys(fields).map((name) => [name, ''])),
        styles: {},
      },
    },
  ]);
  const offered = installedThemeBlocks.filter((block) => block.themeId === themeId);
  const hidden = installedThemeBlocks.filter((block) => block.themeId !== themeId);
  return {
    ...config,
    categories: {
      ...config.categories,
      ...(offered.length > 0
        ? {
            theme: {
              title: themeOf(themeId).name,
              components: offered.map(({ type }) => type as unknown as BlockType),
            },
          }
        : {}),
      // Puck lists blocks without a category under "other": these are kept out of the list.
      ...(hidden.length > 0
        ? {
            otherThemes: {
              visible: false,
              components: hidden.map(({ type }) => type as unknown as BlockType),
            },
          }
        : {}),
    },
    components: {
      ...rendered,
      ...Object.fromEntries(themed),
    } as unknown as BuilderConfig['components'],
  };
}

/**
 * A lesson's editor (ADR 0031): only the settings a lesson keeps (its classes and CSS; its course's pages carry the
 * search engine fields) and only the blocks lessons allow, in the block list and its categories, so a block added to
 * pages later reaches lessons only through `LESSON_BLOCK_TYPES`.
 */
function lessonConfig(config: BuilderConfig): BuilderConfig {
  const kept: readonly string[] = LESSON_ROOT_FIELDS;
  const allowed: readonly string[] = LESSON_BLOCK_TYPES;
  const fields = Object.fromEntries(
    Object.entries(config.root?.fields ?? {}).filter(([name]) => kept.includes(name)),
  ) as Fields<RootProps>;
  const categories = Object.fromEntries(
    Object.entries(config.categories ?? {}).flatMap(([id, category]) => {
      const components = (category.components ?? []).filter((type) => allowed.includes(type));
      return components.length > 0 ? [[id, { ...category, components }]] : [];
    }),
  );
  return {
    ...config,
    root: { ...config.root, fields },
    categories,
    components: variantBlocks(config.components, 'lesson'),
  };
}
