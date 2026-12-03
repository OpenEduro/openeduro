import type { CustomField, RichtextField } from '@puckeditor/core';
import { ICON_NAMES, type IconName } from '../../../lib/icons';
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
} from '../../../lib/page-content';
import type { Styles } from '../../../lib/page-styles/model';
import type { PropertyName } from '../../../lib/page-styles/properties';
import type { Sides } from '../../../lib/page-styles/values';
import { BASE_LOOK, renderConfig, type BlockType, type BuilderConfig } from './blocks';
import { AreaLabelField } from './editor-fields';
import { StylesField } from './style-fields';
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
  | 'rel';

/** Labels of the editor, from `web.builder`. */
export type BuilderLabel =
  | `blocks.${BlockType}`
  | `categories.${'structure' | 'text' | 'actions'}`
  | `fields.${FieldLabel}`
  | `levels.${HeadingLevel}`
  | `tags.${ContainerTag}`
  | `rels.${(typeof LINK_RELS)[number]}`
  | `icons.${IconName}`
  | 'yes'
  | 'no';
export type Translate = (key: BuilderLabel) => string;

/** The style properties each kind of block offers (stage B3 adds the other groups of ADR 0020). */
const LAYOUT_STYLES = [
  'display',
  'flexDirection',
  'flexWrap',
  'justifyContent',
  'alignItems',
  'gap',
  'gridColumns',
] as const;
const CONTAINER_STYLES = [
  ...LAYOUT_STYLES,
  'padding',
  'textAlign',
  'color',
  'backgroundColor',
] as const;
const TEXT_STYLES = ['fontSize', 'textAlign', 'color', 'backgroundColor', 'display'] as const;
const BOX_TEXT_STYLES = [...TEXT_STYLES, 'padding'] as const;
const BUTTON_STYLES = ['fontSize', 'padding', 'color', 'backgroundColor', 'display'] as const;
const ICON_STYLES = ['fontSize', 'color', 'display'] as const;
const DIVIDER_STYLES = ['color', 'display'] as const;
const TABLE_STYLES = [...BOX_TEXT_STYLES, 'columnWidths', 'rowHeights'] as const;

const stylesField = (
  block: BlockType,
  properties: readonly PropertyName[],
): CustomField<Styles> => ({
  type: 'custom',
  render: ({ value, onChange }) => (
    <StylesField
      properties={properties}
      base={BASE_LOOK[block]}
      value={value}
      onChange={onChange}
    />
  ),
});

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
 * stay out of the public page.
 */
export function editorConfig(t: Translate): BuilderConfig {
  const { root, components } = renderConfig();
  const yesNo = (label: string) => ({
    type: 'radio' as const,
    label,
    options: [
      { label: t('no'), value: false },
      { label: t('yes'), value: true },
    ],
  });
  return {
    root: {
      ...root,
      fields: {
        title: { type: 'text', label: t('fields.title') },
        description: { type: 'textarea', label: t('fields.description') },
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
      actions: { title: t('categories.actions'), components: ['Button', 'Icon'] },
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
          styles: stylesField('Container', CONTAINER_STYLES),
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
            options: HEADING_LEVELS.map((level) => ({ label: t(`levels.${level}`), value: level })),
          },
          styles: stylesField('Heading', TEXT_STYLES),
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
        fields: { text: richTextField(t('fields.text')), styles: stylesField('Text', TEXT_STYLES) },
        defaultProps: { text: '', styles: {} },
      },
      Quote: {
        ...components.Quote,
        label: t('blocks.Quote'),
        fields: {
          quote: richTextField(t('fields.quote')),
          source: { type: 'text', label: t('fields.source'), contentEditable: true },
          styles: stylesField('Quote', BOX_TEXT_STYLES),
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
          styles: stylesField('DefinitionList', BOX_TEXT_STYLES),
        },
        defaultProps: { items: [], styles: {} },
      },
      Divider: {
        ...components.Divider,
        label: t('blocks.Divider'),
        fields: { styles: stylesField('Divider', DIVIDER_STYLES) },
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
          styles: stylesField('Table', TABLE_STYLES),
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
          styles: stylesField('Details', BOX_TEXT_STYLES),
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
          styles: stylesField('Icon', ICON_STYLES),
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
          styles: stylesField('Button', BUTTON_STYLES),
        },
        defaultProps: { label: '', href: '', newTab: false, rel: [], styles: {} },
      },
    },
  };
}
