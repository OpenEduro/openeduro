'use client';

import { Button, Tabs } from '@openeduro/ui';
import { useGetPuck } from '@puckeditor/core';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { pasteStyles, sanitizeStyles } from '../../../lib/page-styles/model';
import type { BlockType } from './blocks';
import { STYLE_PROPERTIES } from './editor-config';
import { HeadingOutlinePanel } from './editor-fields';
import { StateSwitcher, usePanelState, usePuck, type PanelTab } from './styles/panel-state';

/** The fields of a block's HTML: its element and name, a link's tab and `rel` (mockup `Builder`: "Zaawansowane"). */
const ADVANCED_FIELDS: Partial<Record<BlockType, readonly string[]>> = {
  Container: ['tag', 'label'],
  Button: ['newTab', 'rel'],
};

const isBlockType = (type: unknown): type is BlockType =>
  typeof type === 'string' && Object.hasOwn(STYLE_PROPERTIES, type);

const TABS: readonly PanelTab[] = ['content', 'style', 'advanced'];

/** Where the selected block is (Puck's item selector). */
interface ItemSelector {
  index: number;
  zone?: string;
}

/** Copying a block's styles and pasting them onto another block (B3). */
function StyleClipboard({ type }: { type: BlockType }) {
  const t = useTranslations('web.builder');
  const getPuck = useGetPuck();
  const { clipboard, setClipboard, announce } = usePanelState();
  const paste = () => {
    const { selectedItem, dispatch, getSelectorForId } = getPuck();
    const id = selectedItem?.props.id;
    const selector = typeof id === 'string' ? getSelectorForId(id) : undefined;
    if (!clipboard || !selectedItem || !selector) {
      announce(t('clipboard.empty'));
      return;
    }
    const { styles, skipped } = pasteStyles(clipboard.styles, STYLE_PROPERTIES[type]);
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
            const block = t(`blocks.${type}`);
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
  const { tab, setTab } = usePanelState();
  const type = usePuck((puck) => puck.selectedItem?.type);
  if (!itemSelector || !isBlockType(type)) {
    return (
      <>
        <HeadingOutlinePanel />
        {children}
      </>
    );
  }
  const advanced = ADVANCED_FIELDS[type] ?? [];
  const named = Object.entries(fields);
  const content = named.filter(([name]) => name !== 'styles' && !advanced.includes(name));
  const html = named.filter(([name]) => advanced.includes(name));
  return (
    <>
      <HeadingOutlinePanel />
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
                <StateSwitcher />
                {fields.styles}
              </div>
            ),
          },
          {
            value: 'advanced',
            label: t('tabs.advanced'),
            content: (
              <div className="flex flex-col">
                {html.length > 0 ? (
                  fieldsOf(html)
                ) : (
                  <p className="px-4 pb-4 text-sm text-text-secondary">{t('advanced.none')}</p>
                )}
                <StyleClipboard type={type} />
              </div>
            ),
          },
        ]}
      />
    </>
  );
}
