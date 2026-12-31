import { funnelChoices } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getFunnel } from '@openeduro/funnels';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import '@xyflow/react/dist/base.css';
import { getOrm } from '../../../../../../lib/db';
import { requirePlatform } from '../../../../../../lib/platform';
import { FunnelEditor } from './funnel-editor';

type Params = Promise<{ funnelId: string }>;

/** The funnel of the address, read once per request; another platform's funnel is not found. */
const loadFunnel = cache(async (id: string) => {
  const { tenantId } = await requirePlatform();
  const found = await withTenant(await getOrm(), tenantId, async (em) => {
    const context = { em, tenantId };
    const funnel = await getFunnel(context, id);
    if (!funnel) return null;
    const choices = await funnelChoices(context);
    // Nobody enters a funnel twice, so one never moves people to itself.
    const funnels = choices.funnels.filter((each) => each.id !== funnel.id);
    return { funnel, choices: { ...choices, funnels } };
  });
  if (!found) notFound();
  return found;
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return { title: (await loadFunnel((await params).funnelId)).funnel.name };
}

/**
 * Mockup `Funnel` (PLAN 4b, ADR 0050): the funnel as a full-screen canvas editor, outside the panel's shell. The draft
 * is saved as it changes; publishing makes it what new people go through.
 */
export default async function FunnelEditorPage({ params }: { params: Params }) {
  const { funnel, choices } = await loadFunnel((await params).funnelId);
  return (
    <FunnelEditor
      funnel={{
        id: funnel.id,
        name: funnel.name,
        status: funnel.status,
        revision: funnel.revision,
        savedAt: funnel.draftSavedAt.toISOString(),
      }}
      draft={funnel.draft}
      choices={choices}
    />
  );
}
