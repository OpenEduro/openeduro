'use client';

import { Button, Dialog } from '@openeduro/ui';
import { Puck, createUsePuck, useGetPuck, type Overrides } from '@puckeditor/core';
import '@puckeditor/core/puck.css';
import { Laptop, Monitor, MonitorUp, Smartphone, Tablet } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { compilePageCss } from '@openeduro/page-document/styles/compile';
import { DEVICES, EDITOR_WIDTHS, type Device } from '@openeduro/page-document/styles/devices';
import type { BuilderData, BuilderVariant, PageMetadata } from './blocks';
import { editorConfig } from './editor-config';
import { PageOffersContext, type PageOffers } from './offer-field';
import { BlockActionBar, InsertableDrawerItem } from './block-actions';
import { EditorAccessibility } from './editor-a11y';
import { BuilderVariantContext } from './editor-fields';
import { PageImagesContext, type PageImages } from './image-field';
import { PanelFields } from './panel-tabs';
import { EditorThemeContext, type EditorTheme } from './theme-context';
import { useLivePatch } from './styles/live-styles';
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

/**
 * A lesson's default heading sizes, smaller than the lesson's title, as the student area sets them (`student-area.css`,
 * ADR 0031): keep the two in step. Only the variable `builder.css` sizes headings with, without specificity, so the
 * creator's own sizes win over it.
 */
const LESSON_HEADING_SCALE = [
  ':where(.oe-page h2.oe-heading){--oe-heading-size:20px}',
  ':where(.oe-page h3.oe-heading){--oe-heading-size:18px}',
  ':where(.oe-page :is(h4,h5,h6).oe-heading){--oe-heading-size:16px}',
  '@media (width < 40rem){',
  ':where(.oe-page h2.oe-heading){--oe-heading-size:18px}',
  ':where(.oe-page h3.oe-heading){--oe-heading-size:16px}}',
].join('');

/**
 * The page's compiled stylesheet in the preview, recompiled on every change, exactly as the public page gets it. A
 * lesson's content gets the student area's heading sizes too.
 */
function PreviewStyles() {
  const variant = useContext(BuilderVariantContext);
  const data = usePuck((state) => state.appState.data);
  const theme = useContext(EditorThemeContext);
  const live = useLivePatch();
  // A change still in progress (a colour being picked, CSS being typed) is shown here only; the page changes once.
  const css = useMemo(() => compilePageCss(live ? live(data) : data), [data, live]);
  return (
    <>
      {variant === 'lesson' ? <style data-oe-lesson-styles="">{LESSON_HEADING_SCALE}</style> : null}
      {theme ? <style data-oe-theme={theme.id}>{theme.css}</style> : null}
      <style data-oe-page-styles="">{css}</style>
    </>
  );
}

/** The top bar's actions of the page being edited; the sandbox shows its JSON instead. */
const HeaderActionsContext = createContext<ReactNode>(null);

function HeaderActions() {
  return useContext(HeaderActionsContext) ?? <PublishAction />;
}

// One object for the editor's lifetime: a new override would remount what it renders and lose its focus.
const OVERRIDES: Partial<Overrides> = {
  headerActions: () => <HeaderActions />,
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
export function BuilderEditor({
  data,
  title,
  path,
  actions,
  onChange,
  metadata,
  images = null,
  offers = null,
  variant = 'page',
  theme = null,
}: {
  data: BuilderData;
  /** The top bar's title: the page's name (the sandbox's own title by default). */
  title?: string;
  /** The page's address under its title. */
  path?: string;
  /** The top bar's actions (save state, preview, versions, publish, close). */
  actions?: ReactNode;
  /** Every change of the page, for the autosave. */
  onChange?: (data: BuilderData) => void;
  /** What the blocks need to render, such as where images are served. */
  metadata?: PageMetadata;
  /** How images are uploaded; without it image fields say they are not available. */
  images?: PageImages | null;
  /** What a page's offers may show (ADR 0043). */
  offers?: PageOffers | null;
  /** A page (the default) or a lesson's content (ADR 0031): its settings, heading levels and blocks. */
  variant?: BuilderVariant;
  /** The platform's theme, for a page (ADR 0040). */
  theme?: EditorTheme | null;
}) {
  const t = useTranslations('web.builder');
  const language = useLocale() === 'en' ? 'en' : 'pl';
  const themeId = theme?.id;
  const config = useMemo(
    () => editorConfig((key) => t(key), variant, { ...(themeId ? { themeId } : {}), language }),
    [t, variant, themeId, language],
  );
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
  // Raw templates (our own messages, all strings): Puck fills in its placeholders such as {label} itself. A lesson's
  // content replaces the page's wording ("Strona") with its own (`web.builder.lesson.puck`).
  const dictionary = useMemo(
    () => ({
      ...(t.raw('puck') as Record<string, string>),
      ...(variant === 'lesson' ? (t.raw('lesson.puck') as Record<string, string>) : {}),
    }),
    [t, variant],
  );
  useLightEditor();
  const editor = (
    <PanelStateProvider>
      <PageImagesContext.Provider value={images}>
        <HeaderActionsContext.Provider value={actions ?? null}>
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
              headerTitle={title ?? t('title')}
              {...(path ? { headerPath: path } : {})}
              {...(onChange ? { onChange } : {})}
              {...(metadata ? { metadata: { ...metadata } } : {})}
              overrides={OVERRIDES}
            />
          </div>
        </HeaderActionsContext.Provider>
      </PageImagesContext.Provider>
    </PanelStateProvider>
  );
  return (
    <EditorThemeContext.Provider value={theme}>
      <PageOffersContext.Provider value={offers}>
        <BuilderVariantContext.Provider value={variant}>{editor}</BuilderVariantContext.Provider>
      </PageOffersContext.Provider>
    </EditorThemeContext.Provider>
  );
}
