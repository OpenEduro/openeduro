import { unsubscribeByNotice } from '@openeduro/app';
import { withTenant } from '@openeduro/db';
import { getBus } from './bus';
import { getOrm } from './db';

/**
 * Withdraws the marketing consent of whoever the emailed notice was for (ADR 0054), without signing in. `bad-link` for
 * an id that names no emailed notice of this platform.
 */
export async function unsubscribe(
  tenantId: string,
  noticeId: string,
): Promise<'done' | 'bad-link' | 'failed'> {
  try {
    const bus = await getBus();
    const done = await withTenant(await getOrm(), tenantId, (em) =>
      unsubscribeByNotice({ em, tenantId }, bus, noticeId),
    );
    return done ? 'done' : 'bad-link';
  } catch (error) {
    console.error('Unsubscribing failed:', error instanceof Error ? error.name : 'unknown');
    return 'failed';
  }
}
