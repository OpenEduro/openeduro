import type { CustomField } from '@puckeditor/core';
import { HEADING_LEVELS, type HeadingLevel } from '../../../lib/page-content';
import {
  isAlign,
  isColumns,
  isFontSize,
  isSpacing,
  type Align,
  type Responsive,
  type Spacing,
} from '../../../lib/responsive-values';
import { HEADING_FONT_SIZE, TEXT_FONT_SIZE, renderConfig, type BuilderConfig } from './blocks';
import {
  AlignControl,
  ColumnsControl,
  FontSizeControl,
  ResponsiveField,
  SpacingControl,
  type ControlProps,
  type FieldLabel,
} from './responsive-field';

/** Labels of the editor, from `web.builder`. */
export type BuilderLabel =
  | `blocks.${'section' | 'columns' | 'group' | 'heading' | 'text' | 'button'}`
  | `fields.${'text' | 'level' | 'label' | 'href' | 'title' | 'description'}`
  | `levels.${HeadingLevel}`;
export type Translate = (key: BuilderLabel) => string;

function responsiveField<T>(spec: {
  label: FieldLabel;
  isValid: (value: unknown) => value is T;
  fallback: T;
  Control: React.ComponentType<ControlProps<T>>;
}): CustomField<Responsive<T>> {
  return {
    type: 'custom',
    render: ({ value, onChange }) => (
      <ResponsiveField {...spec} value={value} onChange={onChange} />
    ),
  };
}

const ZERO_SPACING: Spacing = { top: 0, right: 0, bottom: 0, left: 0 };
const fontSizeField = (fallback: number) =>
  responsiveField({ label: 'fontSize', isValid: isFontSize, fallback, Control: FontSizeControl });
const alignField = () =>
  responsiveField<Align>({
    label: 'align',
    isValid: isAlign,
    fallback: 'left',
    Control: AlignControl,
  });
const paddingField = () =>
  responsiveField({
    label: 'padding',
    isValid: isSpacing,
    fallback: ZERO_SPACING,
    Control: SpacingControl,
  });
const columnsField = () =>
  responsiveField({ label: 'columns', isValid: isColumns, fallback: 1, Control: ColumnsControl });

const DESKTOP_PADDING: Spacing = { top: 40, right: 40, bottom: 40, left: 40 };

/**
 * The editor's configuration (PLAN 1.9, ADR 0019): the blocks' rendering plus their fields, labels and defaults.
 * Only the editor imports it, so the per-device fields and Puck's editor stay out of the public page.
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
        fields: { padding: paddingField(), content: { type: 'slot' } },
        defaultProps: { padding: { desktop: DESKTOP_PADDING }, content: [] },
      },
      Columns: {
        ...components.Columns,
        label: t('blocks.columns'),
        fields: { columns: columnsField(), items: { type: 'slot' } },
        defaultProps: { columns: { desktop: 2, mobile: 1 }, items: [] },
      },
      Group: {
        ...components.Group,
        label: t('blocks.group'),
        fields: { items: { type: 'slot' } },
        defaultProps: { items: [] },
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
          fontSize: fontSizeField(HEADING_FONT_SIZE),
          align: alignField(),
        },
        defaultProps: {
          text: '',
          level: 'h2',
          fontSize: { desktop: HEADING_FONT_SIZE, mobile: 26 },
          align: { desktop: 'left' },
        },
      },
      Text: {
        ...components.Text,
        label: t('blocks.text'),
        fields: {
          text: { type: 'textarea', label: t('fields.text') },
          fontSize: fontSizeField(TEXT_FONT_SIZE),
          align: alignField(),
        },
        defaultProps: {
          text: '',
          fontSize: { desktop: TEXT_FONT_SIZE },
          align: { desktop: 'left' },
        },
      },
      Button: {
        ...components.Button,
        label: t('blocks.button'),
        fields: {
          label: { type: 'text', label: t('fields.label') },
          href: { type: 'text', label: t('fields.href') },
          align: alignField(),
        },
        defaultProps: { label: '', href: '', align: { desktop: 'left' } },
      },
    },
  };
}
