import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import '@openeduro/theme-sdk/builder/builder.css';
import { editorSafeData, type BuilderData } from '@openeduro/theme-sdk/builder/blocks';
import { BuilderEditor } from '@openeduro/theme-sdk/builder/editor';
import sample from './sample-page.json';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('web.builder');
  return { title: t('title') };
}

// The Puck prototype of PLAN 1.9 (ADR 0019); like /dev/ui, only served when ENABLE_UI_SHOWCASE=1.
export default function BuilderPrototypePage() {
  if (process.env.ENABLE_UI_SHOWCASE !== '1') notFound();
  return <BuilderEditor data={editorSafeData(sample as unknown as BuilderData)} />;
}
