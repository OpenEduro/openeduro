import { pageMetadata } from '@openeduro/page-document/content';
import type { PageDocument } from '@openeduro/page-document/document';
import { styleSheetKey } from '@openeduro/page-document/styles/compile';
import { Render } from '@puckeditor/core/rsc';
import { renderConfig, type BuilderData, type BuilderVariant } from './blocks';
import type { OfferViews } from './offer';
import type { SignUpView } from './sign-up';

/**
 * A stored page as visitors get it (PLAN 4, ADR 0019, 0020 and 0027): plain HTML from the blocks' render (no editor
 * code) and the page's compiled stylesheet, which React puts in the document's head. The preview of a draft and the
 * public page both render through here, and so does a lesson's content in the student area (ADR 0031).
 */
export function PageView({
  document,
  css,
  mediaBase,
  themeCss,
  offers,
  signUp,
  variant = 'page',
}: {
  document: PageDocument;
  css: string;
  /** Where the images are served: a page's under `/media/<tenant>`, a lesson's under `/learn/media/<lesson>`. */
  mediaBase: string;
  /** The platform's theme (`themeCss`, ADR 0040); a lesson has none. */
  themeCss?: string;
  /** What a sales page sells, as it is now (ADR 0043). */
  offers?: OfferViews;
  /** The form of a free product (ADR 0044). */
  signUp?: SignUpView | null;
  /** A page (the default) or a lesson's content inside the student area. */
  variant?: BuilderVariant;
}) {
  return (
    <>
      {themeCss ? (
        <style href={styleSheetKey(themeCss)} precedence="default">
          {themeCss}
        </style>
      ) : null}
      {css ? (
        // Named by its content: React keeps one stylesheet per name and replaces it only under a new name.
        <style href={styleSheetKey(css)} precedence="default">
          {css}
        </style>
      ) : null}
      <Render
        config={renderConfig(variant)}
        data={document as unknown as BuilderData}
        metadata={{ mediaBase, ...(offers ? { offers } : {}), ...(signUp ? { signUp } : {}) }}
      />
    </>
  );
}

/** The page's own title and description, without the panel's " · OpenEduro": it is the creator's page. */
export function pageTitle(document: PageDocument, fallback: string) {
  const { title, description } = pageMetadata(document.root.props);
  return { title: { absolute: title ?? fallback }, ...(description ? { description } : {}) };
}
