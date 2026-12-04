'use client';

import { Button, Dialog } from '@openeduro/ui';
import { Puck, createUsePuck, useGetPuck, type Overrides } from '@puckeditor/core';
import '@puckeditor/core/puck.css';
import { Laptop, Monitor, MonitorUp, Smartphone, Tablet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { mapBlocks } from '../../../lib/page-walk';
import { compilePageCss } from '../../../lib/page-styles/compile';
import { DEVICES, EDITOR_WIDTHS, type Device } from '../../../lib/page-styles/devices';
import type { BuilderData } from './blocks';
import { editorConfig } from './editor-config';
import { BlockActionBar, InsertableDrawerItem } from './block-actions';
import { EditorAccessibility } from './editor-a11y';
import { PanelFields } from './panel-tabs';
import { useLiveStyles } from './styles/live-styles';
import { PanelStateProvider } from './styles/panel-state';

const usePuck = createUsePuck();

const ICONS: Record<Device, ReactNode> = {
  ultraWide: <MonitorUp aria-hidden="true" size={16} />,
  wide: <Monitor aria-hidden="true" size={16} />,
  desktop: <Laptop aria-hidden="true" size={16} />,
  tablet: <Tablet aria-hidden="true" size={16} />,
  mobile: <Smartphone aria-hidden="true" size={16} />,
};

/**
 * Publish, as a real button: Puck 0.24 renders its own as a `<span>` with a click handler, with no role and no
 * keyboard access (WCAG 2.1.1, 4.1.2; ADR 0019). It opens the published JSON, as nothing is saved yet (pages are
 * stored by the pages module, Phase 4), and the dialog gives the focus back to it when it closes.
 */
function PublishAction() {
  const t = useTranslations('web.builder');
  const getPuck = useGetPuck();
  const [published, setPublished] = useState<BuilderData | null>(null);
  return (
    <Dialog
      trigger={<Button size="sm">{t('puck.header-publish')}</Button>}
      open={published !== null}
      onOpenChange={(open) => setPublished(open ? (getPuck().appState.data as BuilderData) : null)}
      title={t('published')}
      closeLabel={t('close')}
    >
      {published ? (
        <pre className="max-h-96 overflow-auto rounded-md bg-surface-muted p-3 text-xs break-all whitespace-pre-wrap">
          {JSON.stringify(published)}
        </pre>
      ) : null}
    </Dialog>
  );
}

/** The page's compiled stylesheet in the preview, recompiled on every change, exactly as the public page gets it. */
function PreviewStyles() {
  const data = usePuck((state) => state.appState.data);
  const live = useLiveStyles();
  // A value still moving (a colour being picked) is shown here only; the page changes once it is chosen.
  const css = useMemo(
    () =>
      compilePageCss(
        live
          ? mapBlocks(data, ({ props }) =>
              props.id === live.id ? { ...props, styles: live.styles } : props,
            )
          : data,
      ),
    [data, live],
  );
  return <style data-oe-page-styles="">{css}</style>;
}

// One object for the editor's lifetime: a new override would remount what it renders and lose its focus.
const OVERRIDES: Partial<Overrides> = {
  headerActions: () => <PublishAction />,
  // A selected block's fields in the mockup's tabs; the page's own fields without them.
  fields: ({ children, fields, itemSelector }) => (
    <PanelFields fields={fields} itemSelector={itemSelector ?? null}>
      {children}
    </PanelFields>
  ),
  // Moving a block and inserting one without dragging (ADR 0019).
  actionBar: ({ label, children, parentAction }) => (
    <BlockActionBar label={label} parentAction={parentAction}>
      {children}
    </BlockActionBar>
  ),
  drawerItem: ({ children, name }) => (
    <InsertableDrawerItem name={name}>{children}</InsertableDrawerItem>
  ),
  iframe: ({ children, document }) => (
    <>
      {children}
      {document ? createPortal(<PreviewStyles />, document.head) : null}
      <EditorAccessibility preview={document} />
    </>
  ),
};

/**
 * Puck's editor has a light look only, so the panel's own fields take the light theme's tokens too, whatever the
 * account's theme; the theme comes back when the editor closes. The preview keeps the visitor's theme.
 */
function useLightEditor() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains('dark');
    const wasLight = root.classList.contains('light');
    root.classList.remove('dark');
    root.classList.add('light');
    return () => {
      if (!wasLight) root.classList.remove('light');
      if (wasDark) root.classList.add('dark');
    };
  }, []);
}

/**
 * The Puck editor of the prototype (PLAN 1.9 and 1.10, ADR 0019 and 0020): the five devices as viewports, the state
 * being edited chosen above the fields, and Puck's own interface translated through `web.builder.puck`.
 */
export function BuilderEditor({ data }: { data: BuilderData }) {
  const t = useTranslations('web.builder');
  const config = useMemo(() => editorConfig((key) => t(key)), [t]);
  const viewports = useMemo(
    () =>
      DEVICES.map((device) => ({
        width: EDITOR_WIDTHS[device],
        height: 'auto' as const,
        label: t(`devices.${device}`),
        icon: ICONS[device],
      })),
    [t],
  );
  // Raw templates (our own messages, all strings): Puck fills in its placeholders such as {label} itself.
  const dictionary = useMemo(() => t.raw('puck') as Record<string, string>, [t]);
  useLightEditor();
  return (
    <PanelStateProvider>
      <div className="oe-builder">
        <Puck
          config={config}
          data={data}
          viewports={viewports}
          // The editor opens on the base device.
          ui={{
            viewports: {
              current: { width: EDITOR_WIDTHS.desktop, height: 'auto' },
              controlsVisible: true,
              options: viewports,
            },
          }}
          dictionary={dictionary}
          headerTitle={t('title')}
          overrides={OVERRIDES}
        />
      </div>
    </PanelStateProvider>
  );
}
