import { fileUrl, getFile } from '@openeduro/files';
import type { TenantContext } from '@openeduro/platform';
import { getStorage } from '../../../../lib/media';
import type { LogoView } from '../../../../lib/media-forms';

/** The logo is shown in the wizard while it is open; its signed link lives as long as a video's playback link. */
const LOGO_URL_SECONDS = 6 * 60 * 60;

/** The platform's logo with a signed link, for the brand step; null when the file is not ready. */
export async function logoView(context: TenantContext, fileId: string): Promise<LogoView | null> {
  const file = await getFile(context, fileId);
  if (file?.status !== 'ready' || file.width === null || file.height === null) return null;
  return {
    id: file.id,
    name: file.name,
    size: file.size,
    width: file.width,
    height: file.height,
    url: await fileUrl(context, getStorage(), file.id, { expiresInSeconds: LOGO_URL_SECONDS }),
  };
}
