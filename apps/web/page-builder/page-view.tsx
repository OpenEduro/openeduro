import { pageMetadata } from '@openeduro/page-document/content';
import type { PageDocument } from '@openeduro/page-document/document';
import { styleSheetKey } from '@openeduro/page-document/styles/compile';
import { Render } from '@puckeditor/core/rsc';
import { renderConfig, type BuilderData } from './blocks';

/**
 * A stored page as visitors get it (PLAN 4, ADR 0019, 0020 and 0027): plain HTML from the blocks' render (no editor
 * code) and the page's compiled stylesheet, which React puts in the document's head. The preview of a draft and the
 * public page both render through here.
 */
export function PageView({
  document,
  css,
  mediaBase,
}: {
  document: PageDocument;
  css: string;
  /** Where the platform's page images are served (`/media/<tenant>`). */
  mediaBase: string;
}) {
  return (
    <>
      {css ? (
        // Named by its content: React keeps one stylesheet per name and replaces it only under a new name.
        <style href={styleSheetKey(css)} precedence="default">
          {css}
        </style>
      ) : null}
      <Render
        config={renderConfig()}
        data={document as unknown as BuilderData}
        metadata={{ mediaBase }}
      />
    </>
  );
}

/** The page's own title and description, without the panel's " · OpenEduro": it is the creator's page. */
export function pageTitle(document: PageDocument, fallback: string) {
  const { title, description } = pageMetadata(document.root.props);
  return { title: { absolute: title ?? fallback }, ...(description ? { description } : {}) };
}
