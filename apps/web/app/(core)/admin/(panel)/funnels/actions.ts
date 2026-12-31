'use server';

import { funnelServices } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import {
  FUNNEL_TEMPLATES,
  FunnelError,
  createFunnel,
  deleteFunnel,
  duplicateFunnel,
  getFunnel,
  pauseFunnel,
  publishFunnel,
  renameFunnel,
  resumeFunnel,
  saveFunnelDraft,
  type FunnelDefinition,
  type FunnelStatus,
} from '@openeduro/funnels';
import type { TenantContext } from '@openeduro/platform';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getBus } from '../../../../../lib/bus';
import { getOrm } from '../../../../../lib/db';
import {
  FUNNELS_PATH,
  fittingName,
  funnelFailure,
  type FunnelFailure,
} from '../../../../../lib/funnel-forms';
import { usage } from '../../../../../lib/media';
import { managedPlatform } from '../../../../../lib/platform';

// Server actions of the funnel screens (PLAN 4b, mockups FunnelsList and Funnel): they check who asks and the shape of
// what the client sent, call the funnels module in the tenant's transaction and answer in a form the screens can show.
// No business rules live here.

export type FunnelActionResult<T = null> =
  { ok: true; value: T } | { ok: false; failure: FunnelFailure };

// Server actions are public endpoints: anything of another shape gets the generic failure.
const ID = z.string().max(100);
const REVISION = z.number().int().nonnegative();
// Longer text is never a valid name: refused before any rule reads it.
const NEW_FUNNEL = z.object({ name: z.string().max(500), template: z.enum(FUNNEL_TEMPLATES) });

const UNEXPECTED: FunnelActionResult<never> = {
  ok: false,
  failure: { kind: 'notice', notice: 'unexpected' },
};

/**
 * Runs `work` for the platform in one tenant transaction. A refusal of the module becomes its view; anything
 * unexpected is logged by its kind only (CLAUDE.md invariant 11).
 */
async function inFunnels<T>(
  tenantId: string,
  work: (context: TenantContext) => Promise<T>,
  { refresh = true }: { refresh?: boolean } = {},
): Promise<FunnelActionResult<T>> {
  try {
    const value = await withTenant(await getOrm(), tenantId, (em) => work({ em, tenantId }));
    if (refresh) {
      revalidatePath(FUNNELS_PATH);
      revalidatePath('/admin/search');
    }
    return { ok: true, value };
  } catch (error) {
    const failure = funnelFailure(error);
    if (failure.kind === 'notice' && failure.notice === 'unexpected') {
      console.error('A funnels action failed:', error instanceof Error ? error.name : 'unknown');
    }
    return { ok: false, failure };
  }
}

/** "Utwórz lejek": answers with the new funnel's id. */
export async function createFunnelAction(values: unknown): Promise<FunnelActionResult<string>> {
  const tenantId = await managedPlatform();
  const input = NEW_FUNNEL.safeParse(values);
  if (!tenantId || !input.success) return UNEXPECTED;
  return inFunnels(tenantId, (context) => createFunnel(context, usage, input.data));
}

export async function renameFunnelAction(id: unknown, name: unknown): Promise<FunnelActionResult> {
  const tenantId = await managedPlatform();
  const input = z.object({ id: ID, name: NEW_FUNNEL.shape.name }).safeParse({ id, name });
  if (!tenantId || !input.success) return UNEXPECTED;
  return inFunnels(tenantId, async (context) => {
    await renameFunnel(context, input.data.id, input.data.name);
    return null;
  });
}

/** "Duplikuj": a draft with the same steps, named after the first one; answers with its name. */
export async function duplicateFunnelAction(id: unknown): Promise<FunnelActionResult<string>> {
  const tenantId = await managedPlatform();
  const input = ID.safeParse(id);
  if (!tenantId || !input.success) return UNEXPECTED;
  const t = await getTranslations('web.funnels');
  return inFunnels(tenantId, async (context) => {
    const funnel = await getFunnel(context, input.data);
    if (!funnel) throw new FunnelError('not-found');
    const name = fittingName(t('duplicate.name', { name: funnel.name }));
    await duplicateFunnel(context, usage, input.data, name);
    return name;
  });
}

/** "Wstrzymaj" and "Wznów"; answers with the funnel's status then. */
export async function setFunnelPausedAction(
  id: unknown,
  paused: unknown,
): Promise<FunnelActionResult<FunnelStatus>> {
  const tenantId = await managedPlatform();
  const input = z.object({ id: ID, paused: z.boolean() }).safeParse({ id, paused });
  if (!tenantId || !input.success) return UNEXPECTED;
  const events = await getBus();
  return inFunnels(tenantId, async (context) => {
    if (input.data.paused) await pauseFunnel(context, input.data.id);
    else await resumeFunnel(context, events, input.data.id);
    const funnel = await getFunnel(context, input.data.id);
    if (!funnel) throw new FunnelError('not-found');
    return funnel.status;
  });
}

/** "Usuń lejek", after its confirmation. */
export async function deleteFunnelAction(id: unknown): Promise<FunnelActionResult> {
  const tenantId = await managedPlatform();
  const input = ID.safeParse(id);
  if (!tenantId || !input.success) return UNEXPECTED;
  return inFunnels(tenantId, async (context) => {
    await deleteFunnel(context, input.data);
    return null;
  });
}

/** The editor's autosave: the draft with the revision the editor has. */
export async function saveFunnelDraftAction(
  id: unknown,
  revision: unknown,
  definition: unknown,
): Promise<FunnelActionResult<{ revision: number; savedAt: string }>> {
  const tenantId = await managedPlatform();
  const input = z.object({ id: ID, revision: REVISION }).safeParse({ id, revision });
  if (!tenantId || !input.success) return UNEXPECTED;
  return inFunnels(
    tenantId,
    async (context) => {
      const saved = await saveFunnelDraft(context, input.data.id, {
        revision: input.data.revision,
        definition,
      });
      return { revision: saved.revision, savedAt: saved.savedAt.toISOString() };
    },
    { refresh: false },
  );
}

/** The draft as the server has it: the editor asks after a save whose answer was lost. */
export async function funnelDraftAction(
  id: unknown,
): Promise<FunnelActionResult<{ revision: number; draft: FunnelDefinition }>> {
  const tenantId = await managedPlatform();
  const input = ID.safeParse(id);
  if (!tenantId || !input.success) return UNEXPECTED;
  return inFunnels(
    tenantId,
    async (context) => {
      const funnel = await getFunnel(context, input.data);
      if (!funnel) throw new FunnelError('not-found');
      return { revision: funnel.revision, draft: funnel.draft };
    },
    { refresh: false },
  );
}

/** "Opublikuj" of the draft with the revision the editor has: refused with every unfinished step (`incomplete`). */
export async function publishFunnelAction(
  id: unknown,
  seen: unknown,
): Promise<FunnelActionResult<{ revision: number }>> {
  const tenantId = await managedPlatform();
  const input = z.object({ id: ID, seen: REVISION }).safeParse({ id, seen });
  if (!tenantId || !input.success) return UNEXPECTED;
  const services = funnelServices(await getBus());
  return inFunnels(tenantId, async (context) => {
    const { revision } = await publishFunnel(context, services, input.data.id, input.data.seen);
    return { revision };
  });
}
