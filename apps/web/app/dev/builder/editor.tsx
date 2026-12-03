'use client';

import { Button, Dialog } from '@openeduro/ui';
import { Puck, createUsePuck, useGetPuck, type Overrides } from '@puckeditor/core';
import '@puckeditor/core/puck.css';
import { Laptop, Monitor, MonitorUp, Smartphone, Tablet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { compilePageCss } from '../../../lib/page-styles/compile';
import { DEVICES, EDITOR_WIDTHS, type Device } from '../../../lib/page-styles/devices';
import type { BuilderData } from './blocks';
import { editorConfig } from './editor-config';
import { HeadingOutlinePanel } from './editor-fields';
import { EditingStateProvider, StateSwitcher } from './style-fields';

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
  const css = useMemo(() => compilePageCss(data), [data]);
  return <style data-oe-page-styles="">{css}</style>;
}

// One object for the editor's lifetime: a new override would remount what it renders and lose its focus.
const OVERRIDES: Partial<Overrides> = {
  headerActions: () => <PublishAction />,
  // The page itself has no styles: the state is chosen only for a selected block.
  fields: ({ children, itemSelector }) => (
    <>
      {itemSelector ? <StateSwitcher /> : null}
      <HeadingOutlinePanel />
      {children}
    </>
  ),
  iframe: ({ children, document }) => (
    <>
      {children}
      {document ? createPortal(<PreviewStyles />, document.head) : null}
    </>
  ),
};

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
  return (
    <EditingStateProvider>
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
    </EditingStateProvider>
  );
}
