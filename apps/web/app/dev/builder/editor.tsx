'use client';

import { Button, Dialog } from '@openeduro/ui';
import { Puck, useGetPuck } from '@puckeditor/core';
import '@puckeditor/core/puck.css';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { DEVICES, EDITOR_WIDTHS, type Device } from '../../../lib/responsive-values';
import type { BuilderData } from './blocks';
import { editorConfig } from './editor-config';

const ICONS: Record<Device, 'Monitor' | 'Tablet' | 'Smartphone'> = {
  desktop: 'Monitor',
  tablet: 'Tablet',
  mobile: 'Smartphone',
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

// One object for the editor's lifetime: a new override would remount the button and lose its focus.
const OVERRIDES = { headerActions: () => <PublishAction /> };

/**
 * The Puck editor of the prototype (PLAN 1.9, ADR 0019): the three devices of the mockup `Builder` as viewports,
 * and Puck's own interface translated through `web.builder.puck`.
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
    <Puck
      config={config}
      data={data}
      viewports={viewports}
      dictionary={dictionary}
      headerTitle={t('title')}
      overrides={OVERRIDES}
    />
  );
}
