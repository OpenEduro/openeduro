import type { CustomField } from '@puckeditor/core';
import { HEADING_LEVELS, type HeadingLevel } from '../../../lib/page-content';
import type { Styles } from '../../../lib/page-styles/model';
import type { PropertyName } from '../../../lib/page-styles/properties';
import type { Sides } from '../../../lib/page-styles/values';
import { BASE_LOOK, renderConfig, type BlockType, type BuilderConfig } from './blocks';
import { StylesField } from './style-fields';

/** Labels of the editor, from `web.builder`. */
export type BuilderLabel =
  | `blocks.${'section' | 'columns' | 'group' | 'heading' | 'text' | 'button'}`
  | `fields.${'text' | 'level' | 'label' | 'href' | 'title' | 'description'}`
  | `levels.${HeadingLevel}`;
export type Translate = (key: BuilderLabel) => string;

/** The style properties each kind of block offers (stage B3 adds the other groups of ADR 0020). */
const TEXT_STYLES = ['fontSize', 'textAlign', 'color', 'backgroundColor', 'display'] as const;
const BOX_STYLES = ['padding', 'textAlign', 'color', 'backgroundColor', 'display'] as const;
const COLUMNS_STYLES = ['gridColumns', 'padding', 'display'] as const;
const BUTTON_STYLES = ['fontSize', 'padding', 'color', 'backgroundColor', 'display'] as const;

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

const px = (value: number) => ({ value, unit: 'px' as const });
const padding = (all: number): Sides => ({
  top: px(all),
  right: px(all),
  bottom: px(all),
  left: px(all),
});

/**
 * The editor's configuration (PLAN 1.9 and 1.10, ADR 0019 and 0020): the blocks' rendering plus their fields,
 * labels and defaults. Only the editor imports it, so the style fields and Puck's editor stay out of the public page.
 */
export function editorConfig(t: Translate): BuilderConfig {
  const { root, components } = renderConfig();
  return {
    root: {
      ...root,
      fields: {
        title: { type: 'text', label: t('fields.title') },
        description: { type: 'textarea', label: t('fields.description') },
      },
    },
    components: {
      Section: {
        ...components.Section,
        label: t('blocks.section'),
        fields: { styles: stylesField('Section', BOX_STYLES), content: { type: 'slot' } },
        defaultProps: { styles: { desktop: { normal: { padding: padding(40) } } }, content: [] },
      },
      Columns: {
        ...components.Columns,
        label: t('blocks.columns'),
        fields: { styles: stylesField('Columns', COLUMNS_STYLES), items: { type: 'slot' } },
        defaultProps: {
          styles: {
            desktop: { normal: { gridColumns: 2 } },
            mobile: { normal: { gridColumns: 1 } },
          },
          items: [],
        },
      },
      Group: {
        ...components.Group,
        label: t('blocks.group'),
        fields: { styles: stylesField('Group', BOX_STYLES), items: { type: 'slot' } },
        defaultProps: { styles: {}, items: [] },
      },
      Heading: {
        ...components.Heading,
        label: t('blocks.heading'),
        fields: {
          text: { type: 'text', label: t('fields.text') },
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
        label: t('blocks.text'),
        fields: {
          text: { type: 'textarea', label: t('fields.text') },
          styles: stylesField('Text', TEXT_STYLES),
        },
        defaultProps: { text: '', styles: {} },
      },
      Button: {
        ...components.Button,
        label: t('blocks.button'),
        fields: {
          label: { type: 'text', label: t('fields.label') },
          href: { type: 'text', label: t('fields.href') },
          styles: stylesField('Button', BUTTON_STYLES),
        },
        defaultProps: { label: '', href: '', styles: {} },
      },
    },
  };
}
