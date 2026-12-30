'use client';

import { Button, Select, Tabs } from '@openeduro/ui';
import { useGetPuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import { useEffect, useId, type ReactNode } from 'react';
import { blockClassIds, sanitizeClasses } from '@openeduro/page-document/styles/classes';
import { pasteStyles, sanitizeStyles } from '@openeduro/page-document/styles/model';
import { ClassStylesField } from './classes-fields';
import type { BlockType } from './blocks';
import { useBlockLabel } from './block-label';
import { stylePropertiesOf } from './editor-config';
import { HeadingOutlinePanel } from './editor-fields';
import { StateSwitcher, usePanelState, usePuck, type PanelTab } from './styles/panel-state';

/** The fields of a block's HTML: its element and name, a link's tab and `rel` (mockup `Builder`: "Zaawansowane"). */
const ADVANCED_FIELDS: Partial<Record<BlockType, readonly string[]>> = {
  Container: ['tag', 'label'],
  Button: ['newTab', 'rel'],
};

const TABS: readonly PanelTab[] = ['content', 'style', 'advanced'];

/** Where the selected block is (Puck's item selector). */
interface ItemSelector {
  index: number;
  zone?: string;
}

/** Whose styles the "Styl" tab edits: the element's own or one of its classes (B4). Only shown with classes. */
function StyleTarget({
  classIds,
  target,
  onChange,
}: {
  classIds: string[];
  target: string | null;
  onChange: (classId: string | null) => void;
}) {
  const t = useTranslations('web.builder');
  const fieldId = useId();
  const names = usePuck((puck) => {
    const root = puck.appState.data.root as { props?: Record<string, unknown> };
    return root.props?.classes;
  });
  if (classIds.length === 0) return null;
  const classes = sanitizeClasses(names);
  return (
    <div className="mb-4 flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-sm font-medium text-text-primary">
        {t('classes.target')}
      </label>
      <Select
        id={fieldId}
        value={target ?? ''}
        className="h-8 text-sm"
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{t('classes.element')}</option>
        {classIds.map((id) => (
          <option key={id} value={id}>
            {classes.find((item) => item.id === id)?.name ?? id}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Copying a block's styles and pasting them onto another block (B3). */
function StyleClipboard({ type }: { type: string }) {
  const t = useTranslations('web.builder');
  const getPuck = useGetPuck();
  const blockLabel = useBlockLabel();
  const { clipboard, setClipboard, announce } = usePanelState();
  const paste = () => {
    const { selectedItem, dispatch, getSelectorForId } = getPuck();
    const id = selectedItem?.props.id;
    const selector = typeof id === 'string' ? getSelectorForId(id) : undefined;
    if (!clipboard || !selectedItem || !selector) {
      announce(t('clipboard.empty'));
      return;
    }
    const { styles, skipped } = pasteStyles(clipboard.styles, stylePropertiesOf(type) ?? []);
    dispatch({
      type: 'replace',
      destinationIndex: selector.index,
      destinationZone: selector.zone,
      data: { ...selectedItem, props: { ...selectedItem.props, styles } },
    });
    announce(
      skipped.length > 0
        ? t('clipboard.skipped', {
            properties: skipped.map((property) => t(`properties.${property}`)).join(', '),
          })
        : t('clipboard.pasted'),
    );
  };
  return (
    <section className="flex flex-col gap-2 border-t border-border p-4">
      <h3 className="text-sm font-medium text-text-primary">{t('clipboard.title')}</h3>
      <p className="text-xs text-text-secondary">{t('clipboard.hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            const block = blockLabel(type) ?? type;
            setClipboard({ styles: sanitizeStyles(getPuck().selectedItem?.props.styles), block });
            announce(t('clipboard.copied', { block }));
          }}
        >
          {t('clipboard.copy')}
        </Button>
        {/* Stays in place while there is nothing to paste, so the keyboard focus is not lost. */}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-disabled={clipboard === null}
          onClick={paste}
        >
          {t('clipboard.paste')}
        </Button>
      </div>
    </section>
  );
}

/** Puck's own fields, spaced and divided as Puck's panel does (its rule does not reach inside the tabs). */
const fieldsOf = (fields: [string, ReactNode][]) =>
  fields.map(([name, node]) => (
    <div key={name} className="border-b border-border p-4 last:border-b-0">
      {node}
    </div>
  ));

/**
 * The panel of a selected block in the tabs of the mockup (PLAN 1.10 B3): its content, its styles (with the state
 * being edited) and its HTML with copying styles. The chosen tab stays while another block is selected. The page's
 * own fields (nothing selected) have no tabs.
 */
export function PanelFields({
  children,
  fields,
  itemSelector,
}: {
  children: ReactNode;
  fields: Partial<Record<string, ReactNode>>;
  itemSelector?: ItemSelector | null;
}) {
  const t = useTranslations('web.builder');
  const { tab, setTab, styleTarget, setStyleTarget } = usePanelState();
  const type = usePuck((puck) => puck.selectedItem?.type);
  const selectedId = usePuck((puck) => puck.selectedItem?.props.id);
  const blockClasses = usePuck((puck) => puck.selectedItem?.props.classes);
  const pageClasses = sanitizeClasses(
    usePuck(
      (puck) => (puck.appState.data.root as { props?: Record<string, unknown> }).props?.classes,
    ),
  );
  // Another block's styles start with the element's own.
  useEffect(() => setStyleTarget(null), [selectedId, setStyleTarget]);
  if (!itemSelector || typeof type !== 'string' || !stylePropertiesOf(type)) {
    return (
      <>
        <div className="px-4 pt-4">
          <HeadingOutlinePanel />
        </div>
        {children}
      </>
    );
  }
  // Classes and custom CSS are every block's HTML and CSS settings (B4).
  const advanced = [...(ADVANCED_FIELDS[type as BlockType] ?? []), 'classes', 'css'];
  // Only classes the page still has: an id left from an undo or a stored page is not offered.
  const classIds = blockClassIds(blockClasses, new Set(pageClasses.map(({ id }) => id)));
  const target = styleTarget !== null && classIds.includes(styleTarget) ? styleTarget : null;
  const named = Object.entries(fields);
  const content = named.filter(([name]) => name !== 'styles' && !advanced.includes(name));
  const html = named.filter(([name]) => advanced.includes(name));
  return (
    <>
      <div className="px-4 pt-4">
        <HeadingOutlinePanel />
      </div>
      <Tabs
        label={t('tabs.label')}
        value={tab}
        onValueChange={(next) => setTab(TABS.find((option) => option === next) ?? 'content')}
        tabs={[
          {
            value: 'content',
            label: t('tabs.content'),
            content:
              content.length > 0 ? (
                fieldsOf(content)
              ) : (
                <p className="px-4 pb-4 text-sm text-text-secondary">{t('tabs.noContent')}</p>
              ),
          },
          {
            value: 'style',
            label: t('tabs.style'),
            content: (
              <div className="px-4">
                <StyleTarget classIds={classIds} target={target} onChange={setStyleTarget} />
                <StateSwitcher />
                {target ? <ClassStylesField key={target} classId={target} /> : fields.styles}
              </div>
            ),
          },
          {
            value: 'advanced',
            label: t('tabs.advanced'),
            content: (
              <div className="flex flex-col">
                {fieldsOf(html)}
                <StyleClipboard type={type} />
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
