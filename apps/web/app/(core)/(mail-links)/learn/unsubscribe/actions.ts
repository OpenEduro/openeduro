'use server';

import { studentPlatform } from '../../../../../lib/student-platform';
import { unsubscribe } from '../../../../../lib/unsubscribe';

export async function unsubscribeAction(
  noticeId: unknown,
): Promise<Awaited<ReturnType<typeof unsubscribe>>> {
  if (typeof noticeId !== 'string') return 'bad-link';
  return unsubscribe((await studentPlatform()).platform.id, noticeId);
}
