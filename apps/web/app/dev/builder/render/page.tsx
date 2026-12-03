import { Render } from '@puckeditor/core/rsc';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../lib/page-content';
import { renderConfig, type BuilderData } from '../blocks';
import '../builder.css';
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
 * The stored JSON rendered on the server (PLAN 1.9, ADR 0019): plain HTML and one stylesheet, so the page works
 * without JavaScript and ships none of the editor. Like /dev/ui, only served when ENABLE_UI_SHOWCASE=1.
 */
export default function RenderedPrototypePage() {
  if (process.env.ENABLE_UI_SHOWCASE !== '1') notFound();
  return <Render config={renderConfig()} data={sample as unknown as BuilderData} />;
}
