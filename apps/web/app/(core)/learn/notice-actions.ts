'use server';

import { withTenant } from '@openeduro/db';
import { closeNotice } from '@openeduro/funnels';
import { revalidatePath } from 'next/cache';
import { getOrm } from '../../../lib/db';
import { currentLearner } from '../../../lib/learning';

/** The signed-in person puts their own notice away (ADR 0054). */
export async function closeNoticeAction(noticeId: unknown): Promise<void> {
  const learner = await currentLearner();
  if (!learner || typeof noticeId !== 'string') return;
  const tenantId = learner.area.platform.id;
  await withTenant(await getOrm(), tenantId, (em) =>
    closeNotice({ em, tenantId }, { userId: learner.user.id, noticeId }),
  );
  // Going back to the home must not bring the message back.
  revalidatePath('/learn');
}
