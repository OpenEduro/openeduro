import { Render } from '@puckeditor/core/rsc';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata } from '@openeduro/page-document/content';
import { compilePageCss, styleSheetKey } from '@openeduro/page-document/styles/compile';
import { renderConfig, type BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import '@openeduro/theme-sdk/builder/builder.css';
import sample from '../sample-page.json';

/** The page's own title, without the panel's " · OpenEduro": it is the creator's page, not ours. */
export function generateMetadata(): Metadata {
  if (process.env.ENABLE_UI_SHOWCASE !== '1') return {};
  const { title, description } = pageMetadata(sample.root.props);
  return {
    ...(title ? { title: { absolute: title } } : {}),
    ...(description ? { description } : {}),
  };
}

/**
 * The stored JSON rendered on the server (PLAN 1.9 and 1.10, ADR 0019 and 0020): plain HTML and the page's compiled
 * stylesheet, which React puts in the document's head. The page works without JavaScript and ships none of the
 * editor. Like /dev/ui, only served when ENABLE_UI_SHOWCASE=1.
 */
export default function RenderedPrototypePage() {
  if (process.env.ENABLE_UI_SHOWCASE !== '1') notFound();
  const css = compilePageCss(sample);
  return (
    <>
      {css ? (
        // Named by its content: React keeps one stylesheet per name and replaces it only under a new name.
        <style href={styleSheetKey(css)} precedence="default">
          {css}
        </style>
      ) : null}
      <Render config={renderConfig()} data={sample as unknown as BuilderData} />
    </>
  );
}
